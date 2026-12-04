import {
  AccessRole,
  Notification,
  NotificationType,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from './notifications.service';

export const mockPrisma = {
  user: {
    findMany: jest.fn<
      Promise<
        {
          id: number;
          email?: string;
          fullName?: string;
          phoneNumber?: string | null;
          role?: AccessRole;
          inAppNotificationsEnabled?: boolean;
          externalNotificationsEnabled?: boolean;
        }[]
      >,
      [Prisma.UserFindManyArgs]
    >(),
  },
  notification: {
    createMany: jest.fn<
      Promise<Prisma.BatchPayload>,
      [Prisma.NotificationCreateManyArgs]
    >(),
    findMany: jest.fn<
      Promise<Notification[]>,
      [Prisma.NotificationFindManyArgs]
    >(),
    count: jest.fn<Promise<number>, [Prisma.NotificationCountArgs]>(),
    findFirst: jest.fn<
      Promise<Notification | null>,
      [Prisma.NotificationFindFirstArgs]
    >(),
    updateMany: jest.fn<
      Promise<Prisma.BatchPayload>,
      [Prisma.NotificationUpdateManyArgs]
    >(),
  },
};

export const sharedNotification: Notification = {
  id: 12,
  userId: 7,
  recipientRole: AccessRole.PATIENT,
  type: NotificationType.BOOKING_CONFIRMATION,
  title: 'Booking confirmed',
  message: 'Your appointment is confirmed for 2026-11-21 at 09:30.',
  appointmentId: 31,
  queueEntryId: null,
  isRead: false,
  readAt: null,
  createdAt: new Date('2026-11-20T08:00:00.000Z'),
};

export function resetNotificationMocks(): NotificationsService {
  jest.clearAllMocks();
  mockPrisma.user.findMany.mockResolvedValue([]);
  mockPrisma.notification.createMany.mockResolvedValue({ count: 0 });
  mockPrisma.notification.findMany.mockResolvedValue([]);
  mockPrisma.notification.count.mockResolvedValue(0);
  mockPrisma.notification.findFirst.mockResolvedValue(null);
  mockPrisma.notification.updateMany.mockResolvedValue({ count: 0 });
  return new NotificationsService(mockPrisma as unknown as PrismaService);
}
