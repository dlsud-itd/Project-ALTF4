import { describe, expect, it, jest, beforeEach } from '@jest/globals';
import {
  AccessRole,
  AppointmentStatus,
  NotificationType,
  QueueStatus,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { NotificationRecipientRole } from '../notifications/notification-events';
import { AdminNotificationsService } from '../notifications/admin/admin-notifications.service';
import { QueueEventsService } from '../queue/queue-events.service';
import { QueueLifecycleService } from '../queue/queue-lifecycle.service';
import { SlotBlockingService } from './slot-blocking.service';

describe('SlotBlockingService', () => {
  let service: SlotBlockingService;
  let prisma: {
    clinicSlot: {
      findUnique: jest.Mock<(...args: unknown[]) => Promise<unknown>>;
      findMany: jest.Mock<(...args: unknown[]) => Promise<unknown>>;
      update: jest.Mock<(...args: unknown[]) => Promise<unknown>>;
      updateMany: jest.Mock<(...args: unknown[]) => Promise<unknown>>;
    };
    appointment: {
      updateMany: jest.Mock<(...args: unknown[]) => Promise<unknown>>;
    };
    user: {
      findMany: jest.Mock<(...args: unknown[]) => Promise<unknown>>;
    };
  };
  let notifications: {
    createForRecipients: jest.Mock<(...args: unknown[]) => Promise<number>>;
  };
  let adminNotifications: {
    notifyActiveAdmins: jest.Mock<(...args: unknown[]) => Promise<number>>;
  };
  let queueLifecycle: {
    cancelAppointment: jest.Mock<(...args: unknown[]) => Promise<unknown[]>>;
  };
  let events: {
    emit: jest.Mock<(...args: unknown[]) => void>;
  };

  beforeEach(() => {
    prisma = {
      clinicSlot: {
        findUnique: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
        findMany: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
        update: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
        updateMany: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
      },
      appointment: {
        updateMany: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
      },
      user: {
        findMany: jest
          .fn<(...args: unknown[]) => Promise<unknown>>()
          .mockResolvedValue([{ id: 7 }]),
      },
    };
    notifications = {
      createForRecipients: jest
        .fn<(...args: unknown[]) => Promise<number>>()
        .mockResolvedValue(2),
    };
    adminNotifications = {
      notifyActiveAdmins: jest
        .fn<(...args: unknown[]) => Promise<number>>()
        .mockResolvedValue(1),
    };
    queueLifecycle = {
      cancelAppointment: jest
        .fn<(...args: unknown[]) => Promise<unknown[]>>()
        .mockResolvedValue([
          {
            id: 50,
            dailyQueueId: 4,
            ticketNumber: 'A-001',
            status: QueueStatus.CANCELLED,
          },
        ]),
    };
    events = {
      emit: jest.fn<(...args: unknown[]) => void>(),
    };

    service = new SlotBlockingService(
      prisma as unknown as PrismaService,
      notifications as unknown as NotificationsService,
      adminNotifications as unknown as AdminNotificationsService,
      queueLifecycle as unknown as QueueLifecycleService,
      events as unknown as QueueEventsService,
    );
  });

  it('cancels active appointments without rescheduling and sends BOOKING_CANCELLATION when blocking a slot', async () => {
    prisma.clinicSlot.findUnique.mockResolvedValue({
      id: 10,
      clinicDate: new Date('2099-05-01T00:00:00.000Z'),
      startTime: '09:00',
      endTime: '09:30',
      isBookable: true,
      appointments: [{ id: 101, patientId: 201 }],
    });
    prisma.clinicSlot.update.mockResolvedValue({ id: 10, isBookable: false });

    const result = await service.setSlotBlocked(10, true);

    expect(queueLifecycle.cancelAppointment).toHaveBeenCalledWith(
      101,
      expect.any(Date),
    );
    expect(events.emit).toHaveBeenCalledWith(
      4,
      'queue:updated',
      expect.objectContaining({
        queueEntryId: 50,
        status: QueueStatus.CANCELLED,
      }),
    );
    expect(notifications.createForRecipients).toHaveBeenCalledWith(
      {
        type: NotificationType.BOOKING_CANCELLATION,
        context: {
          appointmentId: 101,
          appointmentDate: '2099-05-01',
          appointmentTime: '09:00',
          cancelledByClinic: true,
        },
      },
      {
        [NotificationRecipientRole.PATIENT]: [201],
        [NotificationRecipientRole.STAFF]: [7],
      },
    );
    expect(result).toEqual({
      message: 'Slot blocked successfully',
      slotId: 10,
      affectedAppointments: 1,
      notificationsSent: 2,
    });
  });

  it('cancels active appointments across upcoming slots and sends BOOKING_CANCELLATION when blocking a day', async () => {
    prisma.clinicSlot.findMany.mockResolvedValue([
      {
        id: 11,
        clinicDate: new Date('2099-05-02T00:00:00.000Z'),
        startTime: '10:00',
        endTime: '10:30',
        appointments: [
          { id: 102, patientId: 202 },
          { id: 103, patientId: 203 },
        ],
      },
    ]);
    prisma.clinicSlot.updateMany.mockResolvedValue({ count: 1 });

    const result = await service.setDayBlocked('2099-05-02', true);

    expect(queueLifecycle.cancelAppointment).toHaveBeenCalledTimes(2);
    expect(notifications.createForRecipients).toHaveBeenCalledTimes(2);
    expect(notifications.createForRecipients).toHaveBeenCalledWith(
      expect.objectContaining({
        type: NotificationType.BOOKING_CANCELLATION,
        context: expect.objectContaining({ cancelledByClinic: true }),
      }),
      expect.any(Object),
    );
    expect(result.notificationsSent).toBe(4);
  });

  it('does not cancel or send notifications when reopening a slot', async () => {
    prisma.clinicSlot.findUnique.mockResolvedValue({
      id: 10,
      clinicDate: new Date('2099-05-01T00:00:00.000Z'),
      startTime: '09:00',
      endTime: '09:30',
      isBookable: false,
      appointments: [{ id: 101, patientId: 201 }],
    });
    prisma.clinicSlot.update.mockResolvedValue({ id: 10, isBookable: true });

    await service.setSlotBlocked(10, false);

    expect(queueLifecycle.cancelAppointment).not.toHaveBeenCalled();
    expect(notifications.createForRecipients).not.toHaveBeenCalled();
    expect(prisma.user.findMany).not.toHaveBeenCalledWith(
      expect.objectContaining({ where: { role: AccessRole.STAFF } }),
    );
  });
});
