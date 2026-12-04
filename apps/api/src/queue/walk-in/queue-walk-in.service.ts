import { randomBytes } from 'crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { NotificationType, Prisma, QueueSource, QueueStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { ACTIVE_QUEUE_STATUSES } from '../../common/clinic.constants';
import { findWalkInClosedReason } from '../../common/clinic-hours';
import { formatTicketNumber } from '../../common/ticket-number.util';
import { WalkInDto } from '../dto/walk-in.dto';
import { notifyActiveStaffInApp } from '../notifications/queue-staff-notification.helper';
import { QueueEventsService } from '../queue-events.service';
import { GRACE_PERIOD_MS, QueueReadService } from '../queue-read.service';
import { buildTicketUrl } from './ticket-url.util';

/** Shared active-status list used inside transactions. */
const ACTIVE_STATUSES = [...ACTIVE_QUEUE_STATUSES];

type CreateEntryResult = {
  createdEntry: { id: number; createdAt: Date; status: QueueStatus; ticketNumber: string };
  ticketNumber: string;
  rawTrackingToken: string;
  queueSession: { fallbackServiceMinutes: number };
};

@Injectable()
export class QueueWalkInService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly queueRead: QueueReadService,
    @Optional() private readonly events?: QueueEventsService,
  ) {}

  async createQueueEntry(
    queueId: number,
    dto: WalkInDto,
    source: QueueSource,
    notifications?: NotificationsService,
    { onePerPhone = false } = {},
  ) {
    if (source !== QueueSource.ONLINE) {
      const closure = await findWalkInClosedReason(this.prisma);
      if (closure) {
        throw new ConflictException(closure);
      }
    }
    await this.ensureQueueOpen(queueId);
    await this.ensureNoDuplicateActiveEntry(queueId, dto.patientId);

    try {
      const result = await this.prisma.$transaction(
        (tx) =>
          this.createEntryInTransaction(tx, queueId, dto, source, onePerPhone),
        { maxWait: 5000, timeout: 15000 },
      );

      const { position, estimatedWaitMinutes } =
        await this.queueRead.getQueuePositionAndWait(
          queueId,
          result.queueSession,
          result.createdEntry.id,
        );

      this.events?.emit(queueId, 'queue:updated', {
        queueId,
        queueEntryId: result.createdEntry.id,
        ticketNumber: result.ticketNumber,
        status: result.createdEntry.status,
        timestamp: result.createdEntry.createdAt.toISOString(),
      });

      await notifyActiveStaffInApp(this.prisma, notifications, {
        type: NotificationType.QUEUE_STATUS_UPDATE,
        context: {
          queueEntryId: result.createdEntry.id,
          ticketNumber: result.ticketNumber,
          status: result.createdEntry.status,
        },
      });

      if (dto.email && !dto.patientId && notifications) {
        void notifications
          .notifyWalkInEmail(dto.email, dto.name, {
            type: NotificationType.QUEUE_STATUS_UPDATE,
            context: {
              queueEntryId: result.createdEntry.id,
              ticketNumber: result.ticketNumber,
              status: result.createdEntry.status,
            },
          })
          .catch(() => undefined);
      }

      return {
        queue_entry_id: result.createdEntry.id,
        queue_id: queueId,
        ticket_number: result.ticketNumber,
        position_in_queue: position,
        estimated_wait_minutes: estimatedWaitMinutes,
        status: result.createdEntry.status,
        tracking_token: result.rawTrackingToken,
        joined_at: result.createdEntry.createdAt.toISOString(),
      };
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException({
          code: 'DUPLICATE_ACTIVE_ENTRY',
          message: 'This patient already has an active queue entry in this session.',
        });
      }
      throw error;
    }
  }

  private async ensureQueueOpen(queueId: number) {
    const queue = await this.queueRead.getQueueOrThrow(queueId);
    if (!queue.isOpen) {
      throw new ConflictException({
        code: 'QUEUE_CLOSED',
        message: 'The queue is closed for today.',
      });
    }
    return queue;
  }

  private async ensureNoDuplicateActiveEntry(
    queueId: number,
    patientId?: number | null,
  ) {
    if (!patientId) return;

    const existing = await this.prisma.queueEntry.findFirst({
      where: { dailyQueueId: queueId, patientId, status: { in: ACTIVE_STATUSES } },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictException({
        code: 'DUPLICATE_ACTIVE_ENTRY',
        message: 'This patient already has an active queue entry in this session.',
      });
    }
  }

  private async createEntryInTransaction(
    tx: Prisma.TransactionClient,
    queueId: number,
    dto: WalkInDto,
    source: QueueSource,
    onePerPhone: boolean,
  ): Promise<CreateEntryResult> {
    const queueSession = await tx.dailyQueue.findUnique({ where: { id: queueId } });
    if (!queueSession) {
      throw new NotFoundException({ code: 'QUEUE_NOT_FOUND', message: 'The target queue session was not found.' });
    }
    if (!queueSession.isOpen) {
      throw new ConflictException({ code: 'QUEUE_CLOSED', message: 'The queue is closed for today.' });
    }

    if (dto.patientId) {
      const existing = await tx.queueEntry.findFirst({
        where: { dailyQueueId: queueId, patientId: dto.patientId, status: { in: ACTIVE_STATUSES } },
        select: { id: true },
      });
      if (existing) {
        throw new ConflictException({ code: 'DUPLICATE_ACTIVE_ENTRY', message: 'This patient already has an active queue entry in this session.' });
      }
    }

    const allocatedQueue = await tx.dailyQueue.update({
      where: { id: queueId },
      data: { nextNumber: { increment: 1 } },
    });
    // Checked after the update above, which locks the queue row, so two quick
    // submissions of the same form cannot both pass.
    if (onePerPhone) {
      const existing = await tx.queueEntry.findFirst({
        where: { dailyQueueId: queueId, phoneNumber: dto.phoneNumber, status: { in: ACTIVE_STATUSES } },
        select: { id: true },
      });
      if (existing) {
        throw new ConflictException({
          code: 'DUPLICATE_ACTIVE_ENTRY',
          message: 'This mobile number is already in the queue. Please ask the clinic staff for your ticket.',
        });
      }
    }
    const latestEntry = await tx.queueEntry.findFirst({
      where: { dailyQueueId: queueId },
      orderBy: { queueNumber: 'desc' },
      select: { queueNumber: true },
    });
    const nextNumber = Math.max(
      allocatedQueue.nextNumber - 1,
      (latestEntry?.queueNumber ?? 0) + 1,
    );
    if (nextNumber >= allocatedQueue.nextNumber) {
      await tx.dailyQueue.update({ where: { id: queueId }, data: { nextNumber: nextNumber + 1 } });
    }

    const ticketNumber = formatTicketNumber(nextNumber, source);
    const rawTrackingToken = `trk_${randomBytes(8).toString('hex')}`;
    const trackingTokenHash = this.queueRead.hashTrackingToken(rawTrackingToken);

    const createdEntry = await tx.queueEntry.create({
      data: {
        dailyQueueId: queueId,
        patientId: dto.patientId ?? null,
        queueNumber: nextNumber,
        ticketNumber,
        source,
        status: QueueStatus.WAITING,
        trackingToken: trackingTokenHash,
        firstName: dto.name,
        phoneNumber: dto.phoneNumber,
        email: dto.email ?? null,
        reasonForVisit: dto.reasonForVisit,
      },
      select: { id: true, createdAt: true, status: true, ticketNumber: true },
    });

    await this.queueRead.recordStatusHistory(tx, createdEntry.id, QueueStatus.WAITING);

    return { createdEntry, ticketNumber, rawTrackingToken, queueSession };
  }

  async joinOnline(
    queueId: number,
    dto: WalkInDto,
    notifications?: NotificationsService,
  ) {
    if (dto.patientId && this.prisma.appointment?.findFirst) {
      const activeAppointment = await this.prisma.appointment.findFirst({
        where: { patientId: dto.patientId, status: 'BOOKED' },
      });
      if (!activeAppointment) {
        throw new BadRequestException({
          code: 'NO_ACTIVE_APPOINTMENT',
          message: 'You must have a confirmed booked appointment to join the queue.',
        });
      }
    }
    return this.createQueueEntry(queueId, dto, QueueSource.ONLINE, notifications);
  }

  async joinWalkIn(
    queueId: number,
    dto: WalkInDto,
    notifications?: NotificationsService,
  ) {
    return this.createQueueEntry(queueId, dto, QueueSource.WALK_IN, notifications);
  }

  // A walk-in filled in by the patient after scanning the clinic's QR code.
  // Nobody is signed in, so an account ID is never accepted.
  async joinSelfWalkIn(
    queueId: number,
    dto: WalkInDto,
    notifications?: NotificationsService,
  ) {
    const ticket = await this.createQueueEntry(
      queueId,
      { ...dto, patientId: undefined },
      QueueSource.WALK_IN,
      notifications,
      { onePerPhone: true },
    );
    // Not awaited: a slow SMS gateway must not hold up the ticket.
    void notifications
      ?.notifyWalkInTrackingSms(
        dto.phoneNumber,
        ticket.ticket_number,
        buildTicketUrl(ticket.tracking_token),
      )
      .catch(() => undefined);
    return ticket;
  }

  async joinStaffGenerated(
    queueId: number,
    dto: WalkInDto,
    notifications?: NotificationsService,
  ) {
    return this.createQueueEntry(queueId, dto, QueueSource.STAFF_GENERATED, notifications);
  }
}
