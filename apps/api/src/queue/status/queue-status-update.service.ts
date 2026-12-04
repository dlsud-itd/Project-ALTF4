import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { NotificationType, Prisma, QueueStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { NotificationRecipientRole } from '../../notifications/notification-events';
import { UpdateEntryStatusDto } from '../dto/update-entry-status.dto';
import { notifyActiveStaffInApp } from '../notifications/queue-staff-notification.helper';
import { QueueEventsService } from '../queue-events.service';
import { QueueReadService } from '../queue-read.service';
import { QueueLifecycleService } from '../queue-lifecycle.service';

@Injectable()
export class QueueStatusUpdateService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: QueueEventsService,
    private readonly queueRead: QueueReadService,
    private readonly lifecycle: QueueLifecycleService,
  ) {}

  async updateEntryStatus(
    queueId: number,
    entryId: number,
    dto: UpdateEntryStatusDto,
    notifications?: NotificationsService,
  ) {
    const now = new Date();
    const newlyNoShowTickets = await this.queueRead.expireCalledEntries(queueId, now);

    if (dto.status === QueueStatus.CALLED) {
      if (dto.notes !== undefined) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: 'Notes are not allowed when status is CALLED.',
        });
      }
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'Use call-next to transition a waiting entry to CALLED.',
      });
    }

    if (
      dto.status === QueueStatus.NO_SHOW &&
      newlyNoShowTickets.length > 0 &&
      this.prisma.queueEntry?.findFirst
    ) {
      const justExpired = await this.prisma.queueEntry.findFirst({
        where: {
          id: entryId,
          dailyQueueId: queueId,
          status: QueueStatus.NO_SHOW,
          ticketNumber: { in: newlyNoShowTickets },
        },
        select: {
          id: true,
          ticketNumber: true,
          status: true,
          updatedAt: true,
          notes: true,
          calledAt: true,
          graceExpiresAt: true,
          consultationStartedAt: true,
          completedAt: true,
          noShowAt: true,
          cancelledAt: true,
        },
      });
      if (justExpired) {
        return this.formatEntryResponse(queueId, justExpired);
      }
    }

    const updated = await this.prisma.$transaction((tx: Prisma.TransactionClient) =>
      this.lifecycle.transitionEntry(tx, {
        queueId, entryId, requestedStatus: dto.status, now, notes: dto.notes,
      }),
    );
    if (!updated) {
      throw new NotFoundException({ code: 'ENTRY_NOT_FOUND', message: 'Queue entry not found.' });
    }

    const totalWaiting = await this.prisma.queueEntry.count({
      where: { dailyQueueId: queueId, status: QueueStatus.WAITING },
    });

    this.events.emit(queueId, 'queue:updated', {
      queueId, queueEntryId: updated.id, ticketNumber: updated.ticketNumber,
      status: updated.status, totalWaiting, timestamp: updated.updatedAt.toISOString(),
      calledAt: updated.calledAt?.toISOString() ?? null,
      graceExpiresAt: updated.graceExpiresAt?.toISOString() ?? null,
      consultationStartedAt: updated.consultationStartedAt?.toISOString() ?? null,
      completedAt: updated.completedAt?.toISOString() ?? null,
      noShowAt: updated.noShowAt?.toISOString() ?? null,
      cancelledAt: updated.cancelledAt?.toISOString() ?? null,
    });

    if (notifications) {
      await this.notifyEntry(updated, {
        type: NotificationType.QUEUE_STATUS_UPDATE,
        context: { queueEntryId: updated.id, ticketNumber: updated.ticketNumber, status: updated.status },
      }, notifications);

      if (updated.status === QueueStatus.NO_SHOW) {
        await notifyActiveStaffInApp(this.prisma, notifications, {
          type: NotificationType.QUEUE_STATUS_UPDATE,
          context: {
            queueEntryId: updated.id,
            ticketNumber: updated.ticketNumber,
            status: QueueStatus.NO_SHOW,
          },
        });
      }
    }

    return this.formatEntryResponse(queueId, updated);
  }

  private formatEntryResponse(
    queueId: number,
    entry: {
      id: number;
      ticketNumber: string;
      status: QueueStatus;
      updatedAt: Date;
      notes: string | null;
      calledAt: Date | null;
      graceExpiresAt: Date | null;
      consultationStartedAt: Date | null;
      completedAt: Date | null;
      noShowAt: Date | null;
      cancelledAt: Date | null;
    },
  ) {
    return {
      queue_entry_id: entry.id,
      queue_id: queueId,
      ticket_number: entry.ticketNumber,
      status: entry.status,
      updated_at: entry.updatedAt.toISOString(),
      notes: entry.notes,
      called_at: entry.calledAt?.toISOString() ?? null,
      grace_expires_at: entry.graceExpiresAt?.toISOString() ?? null,
      consultation_started_at:
        entry.consultationStartedAt?.toISOString() ?? null,
      completed_at: entry.completedAt?.toISOString() ?? null,
      no_show_at: entry.noShowAt?.toISOString() ?? null,
      cancelled_at: entry.cancelledAt?.toISOString() ?? null,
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
}
