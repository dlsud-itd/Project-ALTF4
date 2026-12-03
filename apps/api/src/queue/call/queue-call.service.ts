import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { NotificationType, QueueStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { NotificationRecipientRole } from '../../notifications/notification-events';
import { findClinicClosedReason, toTwelveHour } from '../../common/clinic-hours';
import { hasSlotStarted } from '../../common/is-slot-past.util';
import { CallNextDto } from '../dto/call-next.dto';
import { notifyActiveStaffInApp } from '../notifications/queue-staff-notification.helper';
import { QueueEventsService } from '../queue-events.service';
import { GRACE_PERIOD_MS, QueueReadService } from '../queue-read.service';
import { QueueLifecycleService } from '../queue-lifecycle.service';
import {
  isQueueBookingExpired,
  QueueAppointmentReference,
} from '../read/queue-position.helper';

const BOOKING_EXPIRED_MESSAGE =
  'This booking has expired and can no longer be called or completed.';

const APPOINTMENT_EXPIRY_SELECT = {
  select: {
    status: true,
    slot: {
      select: {
        clinicDate: true,
        startTime: true,
        endTime: true,
      },
    },
  },
} as const;

function isDue(appointment: QueueAppointmentReference | undefined, now: Date): boolean {
  const slot = appointment?.slot;
  return !slot?.clinicDate || !slot.startTime || hasSlotStarted(slot.clinicDate, slot.startTime, now);
}

@Injectable()
export class QueueCallService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: QueueEventsService,
    private readonly queueRead: QueueReadService,
    private readonly lifecycle: QueueLifecycleService,
  ) {}

  async callNext(
    queueId: number,
    dto: CallNextDto,
    notifications?: NotificationsService,
  ) {
    await this.queueRead.getQueueOrThrow(queueId);
    const calledAt = new Date();
    const room = typeof dto.room === 'string' ? dto.room.trim() : '';
    const provider = typeof dto.provider === 'string' ? dto.provider.trim() : '';

    const invalidFields = [
      ...(room.length === 0 || room.length > 60 ? ['room'] : []),
      ...(provider.length === 0 || provider.length > 60 ? ['provider'] : []),
    ];
    if (invalidFields.length > 0) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: `Invalid fields: ${invalidFields.join(', ')}.`,
      });
    }

    const closedReason = await findClinicClosedReason(this.prisma, calledAt);
    if (closedReason) {
      throw new ConflictException({ code: 'CLINIC_CLOSED', message: closedReason });
    }

    await this.queueRead.expireCalledEntries(queueId, calledAt);

    const waitingCandidates = (await this.prisma.queueEntry.findMany({
      where: { dailyQueueId: queueId, status: QueueStatus.WAITING },
      orderBy: [{ createdAt: 'asc' }, { queueNumber: 'asc' }, { id: 'asc' }],
      select: { id: true, appointment: APPOINTMENT_EXPIRY_SELECT },
    })) as { id: number; appointment?: QueueAppointmentReference }[];

    const current = waitingCandidates.filter(
      (entry) => !isQueueBookingExpired(entry.appointment, calledAt),
    );
    // Walk-ins can be called any time; a booked patient waits for their slot.
    const nextEntry = current.find((entry) => isDue(entry.appointment, calledAt));

    if (!nextEntry) {
      const activeCall = await this.prisma.queueEntry.findFirst({
        where: { dailyQueueId: queueId, status: { in: [QueueStatus.CALLED, QueueStatus.IN_CONSULTATION] } },
        select: { id: true },
      });
      if (activeCall) {
        throw new ConflictException({ code: 'STATION_BUSY', message: 'A patient is already called or in consultation.' });
      }
      const nextStart = current
        .map((entry) => entry.appointment?.slot?.startTime)
        .filter((time): time is string => Boolean(time))
        .sort()[0];
      if (nextStart) {
        throw new ConflictException({
          code: 'APPOINTMENT_NOT_DUE',
          message: `No patient can be called yet. The next appointment starts at ${toTwelveHour(nextStart)}.`,
        });
      }
      throw new ConflictException({ code: 'QUEUE_EMPTY', message: 'No patients are waiting.' });
    }

    const graceExpiresAt = new Date(calledAt.getTime() + GRACE_PERIOD_MS);
    const updatedEntry = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.queueEntry.updateMany({
        where: { id: nextEntry.id, dailyQueueId: queueId, status: QueueStatus.WAITING },
        data: { status: QueueStatus.CALLED, calledAt, graceExpiresAt, roomNumber: room, provider },
      });
      if (claimed.count !== 1) {
        throw new ConflictException({ code: 'ALREADY_CALLED', message: 'Another staff member already called the next patient.' });
      }

      const activeCall = await tx.queueEntry.findFirst({
        where: { dailyQueueId: queueId, id: { not: nextEntry.id }, status: { in: [QueueStatus.CALLED, QueueStatus.IN_CONSULTATION] } },
        select: { id: true },
      });
      if (activeCall) {
        throw new ConflictException({ code: 'STATION_BUSY', message: 'A patient is already called or in consultation.' });
      }

      const entry = await tx.queueEntry.findUnique({
        where: { id: nextEntry.id },
        select: {
          id: true,
          patientId: true,
          phoneNumber: true,
          email: true,
          ticketNumber: true,
          status: true,
          firstName: true,
          lastName: true,
          reasonForVisit: true,
          appointment: APPOINTMENT_EXPIRY_SELECT,
        },
      });
      if (!entry) {
        throw new NotFoundException({ code: 'ENTRY_NOT_FOUND', message: 'Queue entry not found.' });
      }
      if (
        isQueueBookingExpired(
          (entry as { appointment?: QueueAppointmentReference }).appointment,
          calledAt,
        )
      ) {
        throw new ConflictException({
          code: 'BOOKING_EXPIRED',
          message: BOOKING_EXPIRED_MESSAGE,
        });
      }
      await this.queueRead.recordStatusHistory(tx, entry.id, QueueStatus.CALLED);
      return entry;
    });

    const patientName = `${updatedEntry.firstName || ''} ${updatedEntry.lastName || ''}`.trim();

    this.events.emit(queueId, 'queue:called', {
      queueId, queueEntryId: updatedEntry.id, ticketNumber: updatedEntry.ticketNumber,
      roomNumber: room, provider, calledAt: calledAt.toISOString(),
      graceExpiresAt: graceExpiresAt.toISOString(),
    });

    if (notifications) {
      await this.notifyEntry(updatedEntry, {
        type: NotificationType.QUEUE_CALL,
        context: { queueEntryId: updatedEntry.id, ticketNumber: updatedEntry.ticketNumber, roomNumber: room },
      }, notifications);
      await this.notifyApproaching(queueId, notifications);
    }

    return {
      queue_entry_id: updatedEntry.id, ticket_number: updatedEntry.ticketNumber,
      patient_name: patientName || null, reason_for_visit: updatedEntry.reasonForVisit || null,
      status: updatedEntry.status, called_at: calledAt.toISOString(),
      grace_expires_at: graceExpiresAt.toISOString(), grace_period_ms: GRACE_PERIOD_MS,
      room_number: room, provider,
    };
  }

  async recallCurrent(
    queueId: number,
    notifications?: NotificationsService,
  ) {
    await this.queueRead.getQueueOrThrow(queueId);
    await this.queueRead.expireCalledEntries(queueId);

    const currentEntry = await this.prisma.queueEntry.findFirst({
      where: { dailyQueueId: queueId, status: QueueStatus.CALLED },
      orderBy: { calledAt: 'desc' },
      select: {
        id: true,
        patientId: true,
        phoneNumber: true,
        email: true,
        firstName: true,
        ticketNumber: true,
        roomNumber: true,
        calledAt: true,
        appointment: APPOINTMENT_EXPIRY_SELECT,
      },
    });

    if (!currentEntry) {
      throw new ConflictException({ code: 'NO_CALLED_PATIENT', message: 'There is no called patient to recall.' });
    }
    if (
      isQueueBookingExpired(
        (currentEntry as { appointment?: QueueAppointmentReference }).appointment,
      )
    ) {
      throw new ConflictException({
        code: 'BOOKING_EXPIRED',
        message: BOOKING_EXPIRED_MESSAGE,
      });
    }

    this.events.emit(queueId, 'queue:called', {
      queueId, queueEntryId: currentEntry.id, ticketNumber: currentEntry.ticketNumber,
      roomNumber: currentEntry.roomNumber || 'Counter 1',
      calledAt: currentEntry.calledAt?.toISOString() ?? new Date().toISOString(),
      recalled: true,
    });

    if (notifications) {
      await this.notifyEntry(currentEntry, {
        type: NotificationType.QUEUE_CALL,
        context: { queueEntryId: currentEntry.id, ticketNumber: currentEntry.ticketNumber, roomNumber: currentEntry.roomNumber || 'Counter 1' },
      }, notifications);
    }

    return {
      queue_entry_id: currentEntry.id,
      ticket_number: currentEntry.ticketNumber,
      status: QueueStatus.CALLED,
    };
  }

  private async notifyEntry(
    entry: {
      patientId?: number | null;
      phoneNumber?: string | null;
      email?: string | null;
      firstName?: string | null;
    },
    event: { type: NotificationType; context: Record<string, unknown> },
    notifications: NotificationsService,
  ): Promise<void> {
    try {
      const typedEvent = event as unknown as Parameters<typeof notifications.createForRecipients>[0];
      if (entry.patientId) {
        await notifications.createForRecipients(typedEvent, {
          [NotificationRecipientRole.PATIENT]: [entry.patientId],
        });
      } else {
        if (entry.phoneNumber) {
          await notifications.notifyWalkInSms(
            entry.phoneNumber,
            event as unknown as Parameters<typeof notifications.notifyWalkInSms>[1],
          );
        }
        if (entry.email) {
          await notifications.notifyWalkInEmail(
            entry.email,
            entry.firstName ?? null,
            event as unknown as Parameters<typeof notifications.notifyWalkInEmail>[2],
          );
        }
      }
    } catch {
    }
  }

  private async notifyApproaching(queueId: number, notifications: NotificationsService): Promise<void> {
    if (!this.prisma.queueEntry?.findMany) return;
    try {
      const approaching = await this.prisma.queueEntry.findMany({
        where: { dailyQueueId: queueId, status: QueueStatus.WAITING },
        orderBy: [{ createdAt: 'asc' }, { queueNumber: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          ticketNumber: true,
          patientId: true,
          phoneNumber: true,
          email: true,
          firstName: true,
          appointment: APPOINTMENT_EXPIRY_SELECT,
        },
      });
      if (!Array.isArray(approaching)) return;
      const eligibleApproaching = approaching
        .filter(
          (entry) =>
            !isQueueBookingExpired(
              (entry as { appointment?: QueueAppointmentReference }).appointment,
            ),
        )
        .slice(0, 2);
      for (const entry of eligibleApproaching) {
        await this.notifyEntry(entry, {
          type: NotificationType.APPROACHING_TURN,
          context: { queueEntryId: entry.id, ticketNumber: entry.ticketNumber },
        }, notifications);
        await notifyActiveStaffInApp(this.prisma, notifications, {
          type: NotificationType.APPROACHING_TURN,
          context: { queueEntryId: entry.id, ticketNumber: entry.ticketNumber },
        });
      }
    } catch {
    }
  }
}
