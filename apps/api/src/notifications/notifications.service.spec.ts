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
});
