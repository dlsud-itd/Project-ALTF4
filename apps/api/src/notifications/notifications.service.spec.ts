import { AccessRole, NotificationType } from '@prisma/client';
import { firstValueFrom, take } from 'rxjs';
import { PrismaService } from '../prisma/prisma.service';
import { EmailChannelService } from './channels/email-channel.service';
import { SmsChannelService } from './channels/sms-channel.service';
import { NotificationRecipientRole } from './notification-events';
import { NotificationsService } from './notifications.service';
import { mockPrisma, resetNotificationMocks } from './notifications.test-utils';

describe('NotificationsService – channel dispatch', () => {
  beforeEach(() => {
    resetNotificationMocks();
  });

  it('dispatches email, patient SMS, and SSE stream events when channels are enabled', async () => {
    const emailChannel = {
      isEnabled: jest.fn().mockReturnValue(true),
      send: jest.fn().mockResolvedValue(true),
    };
    const smsChannel = {
      isEnabled: jest.fn().mockReturnValue(true),
      send: jest.fn().mockResolvedValue(true),
    };
    const channelService = new NotificationsService(
      mockPrisma as unknown as PrismaService,
      emailChannel as unknown as EmailChannelService,
      smsChannel as unknown as SmsChannelService,
    );

    mockPrisma.user.findMany.mockResolvedValue([
      {
        id: 7,
        email: 'patient@dlsud.edu.ph',
        fullName: 'Juan Dela Cruz',
        phoneNumber: '+639171234567',
        role: AccessRole.PATIENT,
      },
      {
        id: 8,
        email: 'staff@dlsud.edu.ph',
        fullName: 'Nurse Jane',
        phoneNumber: '+639179999999',
        role: AccessRole.STAFF,
      },
    ]);
    mockPrisma.notification.createMany.mockResolvedValue({ count: 2 });

    const streamPromise = firstValueFrom(
      channelService.getUserNotificationStream(7).pipe(take(1)),
    );

    await channelService.createForRecipients(
      {
        type: NotificationType.BOOKING_CANCELLATION,
        context: {
          appointmentId: 31,
          appointmentDate: '2026-11-28',
          appointmentTime: '09:30',
        },
      },
      {
        [NotificationRecipientRole.PATIENT]: [7],
        [NotificationRecipientRole.STAFF]: [8],
      },
    );

    const streamEvent = await streamPromise;
    expect(streamEvent.type).toBe('notification:created');
    await new Promise((resolve) => setImmediate(resolve));

    expect(emailChannel.send).toHaveBeenCalledTimes(2);
    expect(smsChannel.send).toHaveBeenCalledTimes(1);
    expect(smsChannel.send).toHaveBeenCalledWith(
      expect.objectContaining({
        to: '+639171234567',
        type: NotificationType.BOOKING_CANCELLATION,
      }),
    );
  });

  it('streams real-time notifications only to the matching recipient userId', async () => {
    const service = new NotificationsService(
      mockPrisma as unknown as PrismaService,
    );
    mockPrisma.user.findMany.mockResolvedValue([
      {
        id: 7,
        email: 'patient7@dlsud.edu.ph',
        fullName: 'Patient Seven',
        role: AccessRole.PATIENT,
      },
    ]);
    mockPrisma.notification.createMany.mockResolvedValue({ count: 1 });

    const user7Events: unknown[] = [];
    const user99Events: unknown[] = [];
    const sub7 = service
      .getUserNotificationStream(7)
      .subscribe((event) => user7Events.push(event));
    const sub99 = service
      .getUserNotificationStream(99)
      .subscribe((event) => user99Events.push(event));

    try {
      await service.createForRecipients(
        {
          type: NotificationType.BOOKING_CONFIRMATION,
          context: {
            appointmentId: 55,
            appointmentDate: '2026-11-28',
            appointmentTime: '10:00',
          },
        },
        { [NotificationRecipientRole.PATIENT]: [7] },
      );

      expect(user7Events).toHaveLength(1);
      expect(user99Events).toHaveLength(0);
    } finally {
      sub7.unsubscribe();
      sub99.unsubscribe();
    }
  });

  it('alerts active admins when repeated external email/SMS delivery failures occur', async () => {
    const emailChannel = {
      isEnabled: jest.fn().mockReturnValue(true),
      send: jest.fn().mockResolvedValue(false),
    };
    const serviceWithFailures = new NotificationsService(
      mockPrisma as unknown as PrismaService,
      emailChannel as unknown as EmailChannelService,
    );

    mockPrisma.user.findMany
      .mockResolvedValueOnce([
        {
          id: 7,
          email: 'p1@dlsud.edu.ph',
          fullName: 'Patient 1',
          role: AccessRole.PATIENT,
        },
      ])
      .mockResolvedValueOnce([
        {
          id: 8,
          email: 'p2@dlsud.edu.ph',
          fullName: 'Patient 2',
          role: AccessRole.PATIENT,
        },
      ])
      .mockResolvedValueOnce([{ id: 99 }])
      .mockResolvedValueOnce([
        {
          id: 99,
          email: 'admin@dlsud.edu.ph',
          fullName: 'Admin One',
          role: AccessRole.ADMIN,
        },
      ]);
    mockPrisma.notification.createMany.mockResolvedValue({ count: 1 });

    await serviceWithFailures.createForRecipients(
      {
        type: NotificationType.BOOKING_CONFIRMATION,
        context: {
          appointmentId: 1,
          appointmentDate: '2026-12-03',
          appointmentTime: '09:00',
        },
      },
      { [NotificationRecipientRole.PATIENT]: [7] },
    );
    await serviceWithFailures.createForRecipients(
      {
        type: NotificationType.BOOKING_CONFIRMATION,
        context: {
          appointmentId: 2,
          appointmentDate: '2026-12-03',
          appointmentTime: '10:00',
        },
      },
      { [NotificationRecipientRole.PATIENT]: [8] },
    );

    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));

    const createManyCalls = mockPrisma.notification.createMany.mock
      .calls as unknown as Array<
      [
        {
          data: Array<{
            userId: number;
            type: NotificationType;
            recipientRole: AccessRole;
          }>;
        },
      ]
    >;
    const adminCall = createManyCalls.find((call) =>
      call[0].data.some(
        (row) => row.type === NotificationType.ADMIN_SYSTEM_ALERT,
      ),
    );
    expect(adminCall).toBeDefined();
    expect(adminCall![0].data[0]).toMatchObject({
      userId: 99,
      type: NotificationType.ADMIN_SYSTEM_ALERT,
      recipientRole: AccessRole.ADMIN,
    });
  });

  it('respects user in-app and external notification preferences independently', async () => {
    const emailChannel = {
      isEnabled: jest.fn().mockReturnValue(true),
      send: jest.fn().mockResolvedValue(true),
    };
    const smsChannel = {
      isEnabled: jest.fn().mockReturnValue(true),
      send: jest.fn().mockResolvedValue(true),
    };
    const service = new NotificationsService(
      mockPrisma as unknown as PrismaService,
      emailChannel as unknown as EmailChannelService,
      smsChannel as unknown as SmsChannelService,
    );

    mockPrisma.user.findMany.mockResolvedValue([
      {
        id: 11,
        email: 'inapp-off@dlsud.edu.ph',
        fullName: 'InApp Off',
        phoneNumber: '+639171234561',
        role: AccessRole.PATIENT,
        inAppNotificationsEnabled: false,
        externalNotificationsEnabled: true,
      },
      {
        id: 12,
        email: 'ext-off@dlsud.edu.ph',
        fullName: 'External Off',
        phoneNumber: '+639171234562',
        role: AccessRole.PATIENT,
        inAppNotificationsEnabled: true,
        externalNotificationsEnabled: false,
      },
    ]);
    mockPrisma.notification.createMany.mockResolvedValue({ count: 1 });

    const createdCount = await service.createForRecipients(
      {
        type: NotificationType.BOOKING_CONFIRMATION,
        context: {
          appointmentId: 50,
          appointmentDate: '2026-12-03',
          appointmentTime: '10:00',
        },
      },
      { [NotificationRecipientRole.PATIENT]: [11, 12] },
    );

    await new Promise((resolve) => setImmediate(resolve));

    expect(createdCount).toBe(1);
    expect(mockPrisma.notification.createMany).toHaveBeenCalledTimes(1);
    expect(mockPrisma.notification.createMany).toHaveBeenCalledWith({
      data: [expect.objectContaining({ userId: 12 })],
    });
    expect(emailChannel.send).toHaveBeenCalledTimes(1);
    expect(emailChannel.send).toHaveBeenCalledWith(
      expect.objectContaining({ to: 'inapp-off@dlsud.edu.ph' }),
    );
    expect(smsChannel.send).toHaveBeenCalledTimes(1);
    expect(smsChannel.send).toHaveBeenCalledWith(
      expect.objectContaining({ to: '+639171234561' }),
    );
  });
});
