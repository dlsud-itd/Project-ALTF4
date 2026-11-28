/**
 * Facade & notification trigger tests for QueueService.
 * Domain-specific tests live in:
 *   - walk-in/queue-walk-in.spec.ts
 *   - call/queue-call.spec.ts
 *   - status/queue-status-update.spec.ts
 *   - status/queue-transitions.spec.ts
 *   - read/queue-metrics.spec.ts
 *   - read/queue-tracking.spec.ts
 */
import { jest } from '@jest/globals';
import { NotificationType, QueueStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationRecipientRole } from '../notifications/notification-events';
import { NotificationsService } from '../notifications/notifications.service';
import { QueueReadService } from './queue-read.service';
import { QueueService } from './queue.service';
import { createQueueTestContext, makeEntry } from './test-utils/queue-mocks';

describe('QueueService – Notification triggers', () => {
  it('notifies called registered patient, approaching waiting patients, and walk-in SMS on callNext and status update', async () => {
    const { prisma, tx, events, lifecycle } = createQueueTestContext();
    const notificationsMock = {
      createForRecipients: jest
        .fn<(...args: unknown[]) => Promise<number>>()
        .mockResolvedValue(1),
      notifyWalkInSms: jest
        .fn<(...args: unknown[]) => Promise<void>>()
        .mockResolvedValue(undefined),
    };
    const queueRead = new QueueReadService(
      prisma as unknown as PrismaService,
      events,
      lifecycle,
      notificationsMock as unknown as NotificationsService,
    );
    const notifiedService = new QueueService(
      prisma as unknown as PrismaService,
      events,
      queueRead,
      lifecycle,
      notificationsMock as unknown as NotificationsService,
    );

    prisma.queueEntry.findMany.mockResolvedValueOnce([]);
    prisma.queueEntry.findFirst.mockResolvedValueOnce({ id: 20 });
    tx.queueEntry.updateMany.mockResolvedValueOnce({ count: 1 });
    tx.queueEntry.findFirst.mockResolvedValueOnce(null);
    tx.queueEntry.findUnique.mockResolvedValueOnce(
      makeEntry({
        id: 20,
        patientId: 77,
        phoneNumber: '+639171234567',
        ticketNumber: 'A-002',
        status: QueueStatus.CALLED,
      }),
    );
    prisma.queueEntry.findMany.mockResolvedValueOnce([
      {
        id: 21,
        ticketNumber: 'A-003',
        patientId: null,
        phoneNumber: '+639179998888',
      },
    ]);

    await notifiedService.callNext(1, {
      room: 'Room 1',
      provider: 'Dr. Santos',
    });

    expect(notificationsMock.createForRecipients).toHaveBeenCalledWith(
      {
        type: NotificationType.QUEUE_CALL,
        context: {
          queueEntryId: 20,
          ticketNumber: 'A-002',
          roomNumber: 'Room 1',
        },
      },
      { [NotificationRecipientRole.PATIENT]: [77] },
    );
    expect(notificationsMock.notifyWalkInSms).toHaveBeenCalledWith(
      '+639179998888',
      {
        type: NotificationType.APPROACHING_TURN,
        context: {
          queueEntryId: 21,
          ticketNumber: 'A-003',
        },
      },
    );
  });
});
