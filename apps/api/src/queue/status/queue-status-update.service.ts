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
    await this.queueRead.expireCalledEntries(queueId, now);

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

    return {
      queue_entry_id: updated.id, queue_id: queueId,
      ticket_number: updated.ticketNumber, status: updated.status,
      updated_at: updated.updatedAt.toISOString(), notes: updated.notes,
      called_at: updated.calledAt?.toISOString() ?? null,
      grace_expires_at: updated.graceExpiresAt?.toISOString() ?? null,
      consultation_started_at: updated.consultationStartedAt?.toISOString() ?? null,
      completed_at: updated.completedAt?.toISOString() ?? null,
      no_show_at: updated.noShowAt?.toISOString() ?? null,
      cancelled_at: updated.cancelledAt?.toISOString() ?? null,
    };
  }

  private async notifyEntry(
    entry: { patientId?: number | null; phoneNumber?: string | null },
    event: { type: NotificationType; context: Record<string, unknown> },
    notifications: NotificationsService,
  ): Promise<void> {
    try {
      const typedEvent = event as unknown as Parameters<typeof notifications.createForRecipients>[0];
      if (entry.patientId) {
        await notifications.createForRecipients(typedEvent, {
          [NotificationRecipientRole.PATIENT]: [entry.patientId],
        });
      } else if (entry.phoneNumber) {
        await notifications.notifyWalkInSms(
          entry.phoneNumber,
          event as unknown as Parameters<typeof notifications.notifyWalkInSms>[1],
        );
      }
    } catch {
    }
  }
}
