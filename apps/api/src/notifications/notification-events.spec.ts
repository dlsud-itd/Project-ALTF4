import { NotificationType, QueueStatus } from '@prisma/client';
import {
  buildNotificationPayload,
  NOTIFICATION_EVENT_RULES,
  NotificationEvent,
  NotificationRecipientRole,
} from './notification-events';

describe('notification event rules', () => {
  const appointmentContext = {
    appointmentId: 31,
    appointmentDate: '2026-11-21',
    appointmentTime: '09:30',
    reasonForVisit: 'FORBIDDEN_REASON',
    diagnosis: 'FORBIDDEN_DIAGNOSIS',
    patientName: 'FORBIDDEN_NAME',
  };
  const queueStatusContext = {
    queueEntryId: 41,
    ticketNumber: 'A-041',
    status: QueueStatus.CALLED,
    reasonForVisit: 'FORBIDDEN_REASON',
    diagnosis: 'FORBIDDEN_DIAGNOSIS',
    patientName: 'FORBIDDEN_NAME',
  };
  const approachingTurnContext = {
    queueEntryId: 41,
    ticketNumber: 'A-041',
    reasonForVisit: 'FORBIDDEN_REASON',
    diagnosis: 'FORBIDDEN_DIAGNOSIS',
    patientName: 'FORBIDDEN_NAME',
  };
  const queueCallContext = {
    queueEntryId: 41,
    ticketNumber: 'A-041',
    roomNumber: 'Room 1',
    reasonForVisit: 'FORBIDDEN_REASON',
    diagnosis: 'FORBIDDEN_DIAGNOSIS',
    patientName: 'FORBIDDEN_NAME',
  };
  const events: NotificationEvent[] = [
    {
      type: NotificationType.BOOKING_CONFIRMATION,
      context: appointmentContext,
    },
    {
      type: NotificationType.BOOKING_CANCELLATION,
      context: appointmentContext,
    },
    {
      type: NotificationType.BOOKING_RESCHEDULE,
      context: appointmentContext,
    },
    {
      type: NotificationType.QUEUE_STATUS_UPDATE,
      context: queueStatusContext,
    },
    {
      type: NotificationType.APPROACHING_TURN,
      context: approachingTurnContext,
    },
    {
      type: NotificationType.QUEUE_CALL,
      context: queueCallContext,
    },
    {
      type: NotificationType.ADMIN_ACCOUNT_EVENT,
      context: {
        title: 'Account deactivated',
        summary: 'Admin deactivated account #12.',
      },
    },
    {
      type: NotificationType.ADMIN_CLINIC_DISRUPTION,
      context: {
        title: 'Slot blocked',
        summary: 'Slot blocked with 2 booked patients.',
        appointmentId: 31,
      },
    },
    {
      type: NotificationType.ADMIN_SYSTEM_ALERT,
      context: {
        title: 'Delivery failure',
        summary: 'Repeated SMTP delivery failures detected.',
      },
    },
  ];

  it('defines a recipient rule, title, and message builder for every event', () => {
    expect(Object.keys(NOTIFICATION_EVENT_RULES).sort()).toEqual(
      events.map((event) => event.type).sort(),
    );

    for (const event of events) {
      const rule = NOTIFICATION_EVENT_RULES[event.type];
      expect(rule.recipients.length).toBeGreaterThan(0);
      expect(
        rule.recipients.every(
          (role) =>
            role === NotificationRecipientRole.PATIENT ||
            role === NotificationRecipientRole.STAFF ||
            role === NotificationRecipientRole.ADMIN,
        ),
      ).toBe(true);
      expect(rule.title).toBeTruthy();
      expect(typeof rule.message).toBe('function');
      if (!rule.recipients.includes(NotificationRecipientRole.ADMIN)) {
        expect(rule.referenceFields.length).toBeGreaterThan(0);
      }
    }
  });

  it('does not render forbidden fields or values in any event template', () => {
    const forbiddenFields = [
      'reasonForVisit',
      'diagnosis',
      'patientName',
      'fullName',
      'phoneNumber',
    ];
    const forbiddenValues = [
      'FORBIDDEN_REASON',
      'FORBIDDEN_DIAGNOSIS',
      'FORBIDDEN_NAME',
    ];

    for (const event of events) {
      const payload = buildNotificationPayload(event);
      const rendered = JSON.stringify(payload);
      const rule = NOTIFICATION_EVENT_RULES[event.type];

      for (const forbiddenValue of forbiddenValues) {
        expect(rendered).not.toContain(forbiddenValue);
      }
      for (const forbiddenField of forbiddenFields) {
        expect(rule.message.toString()).not.toContain(forbiddenField);
      }
    }
  });

  it('includes only the reference fields defined for each event', () => {
    expect(buildNotificationPayload(events[0])).toMatchObject({
      type: NotificationType.BOOKING_CONFIRMATION,
      appointmentId: 31,
    });
    expect(buildNotificationPayload(events[3])).toMatchObject({
      type: NotificationType.QUEUE_STATUS_UPDATE,
      queueEntryId: 41,
    });
  });

  it('builds a cancellation message prompting patients to schedule on another time or day when a slot is blocked', () => {
    const patientPayload = buildNotificationPayload({
      type: NotificationType.BOOKING_CANCELLATION,
      context: {
        ...appointmentContext,
        cancelledByClinic: true,
      },
    });

    expect(patientPayload.message).toContain('cancelled');
    expect(patientPayload.message).toContain('schedule an appointment on another time or day');
  });
});
