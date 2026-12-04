import { AccessRole, NotificationType, QueueStatus } from '@prisma/client';
import {
  buildNotificationPayload,
  NotificationEvent,
  NotificationRecipientRole,
} from './notification-events';
import { NotificationsService } from './notifications.service';
import { mockPrisma, resetNotificationMocks } from './notifications.test-utils';

describe('NotificationsService – createForRecipients', () => {
  let service: NotificationsService;

  beforeEach(() => {
    service = resetNotificationMocks();
  });

  const roleEventCases: {
    event: NotificationEvent;
    recipientRoles: NotificationRecipientRole[];
  }[] = [
    {
      event: {
        type: NotificationType.BOOKING_CONFIRMATION,
        context: {
          appointmentId: 31,
          appointmentDate: '2026-11-21',
          appointmentTime: '09:30',
        },
      },
      recipientRoles: [
        NotificationRecipientRole.PATIENT,
        NotificationRecipientRole.STAFF,
      ],
    },
    {
      event: {
        type: NotificationType.BOOKING_CANCELLATION,
        context: {
          appointmentId: 31,
          appointmentDate: '2026-11-21',
          appointmentTime: '09:30',
        },
      },
      recipientRoles: [
        NotificationRecipientRole.PATIENT,
        NotificationRecipientRole.STAFF,
      ],
    },
    {
      event: {
        type: NotificationType.BOOKING_RESCHEDULE,
        context: {
          appointmentId: 31,
          appointmentDate: '2026-11-22',
          appointmentTime: '10:00',
        },
      },
      recipientRoles: [
        NotificationRecipientRole.PATIENT,
        NotificationRecipientRole.STAFF,
      ],
    },
    {
      event: {
        type: NotificationType.QUEUE_STATUS_UPDATE,
        context: {
          queueEntryId: 41,
          ticketNumber: 'A-041',
          status: QueueStatus.CALLED,
        },
      },
      recipientRoles: [
        NotificationRecipientRole.PATIENT,
        NotificationRecipientRole.STAFF,
      ],
    },
    {
      event: {
        type: NotificationType.APPROACHING_TURN,
        context: { queueEntryId: 41, ticketNumber: 'A-041' },
      },
      recipientRoles: [
        NotificationRecipientRole.PATIENT,
        NotificationRecipientRole.STAFF,
      ],
    },
    {
      event: {
        type: NotificationType.QUEUE_CALL,
        context: {
          queueEntryId: 41,
          ticketNumber: 'A-041',
          roomNumber: 'Room 1',
        },
      },
      recipientRoles: [NotificationRecipientRole.PATIENT],
    },
  ];

  it.each(roleEventCases)(
    'creates for only the allowed roles for $event.type',
    async (eventCase) => {
      const isPatientAllowed = eventCase.recipientRoles.includes(
        NotificationRecipientRole.PATIENT,
      );
      const isStaffAllowed = eventCase.recipientRoles.includes(
        NotificationRecipientRole.STAFF,
      );
      const allowedUsers = [
        ...(isPatientAllowed ? [{ id: 7, role: AccessRole.PATIENT }] : []),
        ...(isStaffAllowed ? [{ id: 8, role: AccessRole.STAFF }] : []),
      ];
      mockPrisma.user.findMany.mockResolvedValue(allowedUsers);
      mockPrisma.notification.createMany.mockResolvedValue({
        count: allowedUsers.length,
      });

      const count = await service.createForRecipients(eventCase.event, {
        [NotificationRecipientRole.PATIENT]: [7],
        [NotificationRecipientRole.STAFF]: [8],
      });

      expect(count).toBe(allowedUsers.length);
      expect(mockPrisma.user.findMany).toHaveBeenCalledWith({
        where: {
          id: {
            in: [
              ...(isPatientAllowed ? [7] : []),
              ...(isStaffAllowed ? [8] : []),
            ],
          },
          role: { in: eventCase.recipientRoles },
        },
        select: {
          id: true,
          email: true,
          fullName: true,
          phoneNumber: true,
          role: true,
          inAppNotificationsEnabled: true,
          externalNotificationsEnabled: true,
        },
      });
      expect(mockPrisma.notification.createMany).toHaveBeenCalledWith({
        data: allowedUsers.map(({ id, role }) => ({
          ...buildNotificationPayload(
            eventCase.event,
            role === AccessRole.STAFF
              ? NotificationRecipientRole.STAFF
              : NotificationRecipientRole.PATIENT,
          ),
          userId: id,
          recipientRole: role,
        })),
      });
    },
  );

  it('does not query or create when there are no eligible recipient IDs', async () => {
    const count = await service.createForRecipients(
      {
        type: NotificationType.QUEUE_CALL,
        context: {
          queueEntryId: 41,
          ticketNumber: 'A-041',
          roomNumber: 'Room 1',
        },
      },
      { [NotificationRecipientRole.STAFF]: [8] },
    );
    expect(count).toBe(0);
    expect(mockPrisma.user.findMany).not.toHaveBeenCalled();
    expect(mockPrisma.notification.createMany).not.toHaveBeenCalled();
  });
});
