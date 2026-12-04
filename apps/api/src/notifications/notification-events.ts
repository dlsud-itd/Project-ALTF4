import { NotificationType, QueueStatus } from '@prisma/client';

export enum NotificationRecipientRole {
  PATIENT = 'PATIENT',
  STAFF = 'STAFF',
  ADMIN = 'ADMIN',
}

export interface AppointmentNotificationContext {
  appointmentId: number;
  appointmentDate: string;
  appointmentTime: string;
  cancelledByClinic?: boolean;
}

export interface QueueNotificationContext {
  queueEntryId: number;
  ticketNumber: string;
  status: QueueStatus;
}

export interface ApproachingTurnContext {
  queueEntryId: number;
  ticketNumber: string;
}

export interface QueueCallContext {
  queueEntryId: number;
  ticketNumber: string;
  roomNumber?: string;
}

export interface AdminAlertContext {
  title: string;
  summary: string;
  appointmentId?: number;
  queueEntryId?: number;
}

export interface NotificationContextByType {
  [NotificationType.BOOKING_CONFIRMATION]: AppointmentNotificationContext;
  [NotificationType.BOOKING_CANCELLATION]: AppointmentNotificationContext;
  [NotificationType.BOOKING_RESCHEDULE]: AppointmentNotificationContext;
  [NotificationType.APPOINTMENT_DELAY]: AppointmentNotificationContext;
  [NotificationType.NEEDS_RESCHEDULE]: AppointmentNotificationContext;
  [NotificationType.RESCHEDULE_REMINDER]: AppointmentNotificationContext;
  [NotificationType.QUEUE_STATUS_UPDATE]: QueueNotificationContext;
  [NotificationType.APPROACHING_TURN]: ApproachingTurnContext;
  [NotificationType.QUEUE_CALL]: QueueCallContext;
  [NotificationType.ADMIN_ACCOUNT_EVENT]: AdminAlertContext;
  [NotificationType.ADMIN_CLINIC_DISRUPTION]: AdminAlertContext;
  [NotificationType.ADMIN_SYSTEM_ALERT]: AdminAlertContext;
}

type NotificationEventType = keyof NotificationContextByType;

export type NotificationEvent = {
  [Type in NotificationEventType]: {
    type: Type;
    context: NotificationContextByType[Type];
  };
}[NotificationEventType];

export interface NotificationReferenceFields {
  appointmentId?: number;
  queueEntryId?: number;
}

export interface NotificationPayload extends NotificationReferenceFields {
  type: NotificationType;
  title: string;
  message: string;
}

export interface NotificationEventRule<Type extends NotificationEventType> {
  recipients: readonly NotificationRecipientRole[];
  referenceFields: readonly (keyof NotificationReferenceFields)[];
  title: string;
  staffTitle?: string;
  message: (context: NotificationContextByType[Type]) => string;
  staffMessage?: (context: NotificationContextByType[Type]) => string;
  references: (
    context: NotificationContextByType[Type],
  ) => NotificationReferenceFields;
}

export const NOTIFICATION_EVENT_RULES: {
  [Type in NotificationEventType]: NotificationEventRule<Type>;
} = {
  [NotificationType.BOOKING_CONFIRMATION]: {
    recipients: [
      NotificationRecipientRole.PATIENT,
      NotificationRecipientRole.STAFF,
    ],
    referenceFields: ['appointmentId'],
    title: 'Booking confirmed',
    staffTitle: 'New patient booking',
    message: ({ appointmentDate, appointmentTime }) =>
      `Your appointment is confirmed for ${appointmentDate} at ${appointmentTime}.`,
    staffMessage: ({ appointmentDate, appointmentTime }) =>
      `A patient booked an appointment for ${appointmentDate} at ${appointmentTime}.`,
    references: ({ appointmentId }) => ({ appointmentId }),
  },
  [NotificationType.BOOKING_CANCELLATION]: {
    recipients: [
      NotificationRecipientRole.PATIENT,
      NotificationRecipientRole.STAFF,
    ],
    referenceFields: ['appointmentId'],
    title: 'Booking cancelled',
    staffTitle: 'Appointment cancelled',
    message: ({ appointmentDate, appointmentTime, cancelledByClinic }) =>
      cancelledByClinic
        ? `Your appointment scheduled for ${appointmentDate} at ${appointmentTime} has been cancelled because this clinic slot is no longer available. Please schedule an appointment on another time or day.`
        : `The appointment scheduled for ${appointmentDate} at ${appointmentTime} was cancelled.`,
    staffMessage: ({ appointmentDate, appointmentTime, cancelledByClinic }) =>
      cancelledByClinic
        ? `The appointment scheduled for ${appointmentDate} at ${appointmentTime} was cancelled because the clinic slot was blocked.`
        : `A patient cancelled the appointment for ${appointmentDate} at ${appointmentTime}.`,
    references: ({ appointmentId }) => ({ appointmentId }),
  },
  [NotificationType.BOOKING_RESCHEDULE]: {
    recipients: [
      NotificationRecipientRole.PATIENT,
      NotificationRecipientRole.STAFF,
    ],
    referenceFields: ['appointmentId'],
    title: 'Booking rescheduled',
    staffTitle: 'Appointment rescheduled',
    message: ({ appointmentDate, appointmentTime }) =>
      `Appointment rescheduled to ${appointmentDate} at ${appointmentTime}.`,
    staffMessage: ({ appointmentDate, appointmentTime }) =>
      `An appointment was rescheduled to ${appointmentDate} at ${appointmentTime}.`,
    references: ({ appointmentId }) => ({ appointmentId }),
  },
  [NotificationType.APPOINTMENT_DELAY]: {
    recipients: [NotificationRecipientRole.PATIENT],
    referenceFields: ['appointmentId'],
    title: 'Clinic running behind',
    message: ({ appointmentTime }) =>
      `The clinic is running behind today. Your ${appointmentTime} appointment may be pushed back. You will stay in the queue, and we'll notify you when you're about to be called.`,
    references: ({ appointmentId }) => ({ appointmentId }),
  },
  [NotificationType.NEEDS_RESCHEDULE]: {
    recipients: [NotificationRecipientRole.PATIENT],
    referenceFields: ['appointmentId'],
    title: 'Please reschedule your appointment',
    message: ({ appointmentTime }) =>
      `We're sorry, we couldn't attend to you at your scheduled time (${appointmentTime}). Your schedule has been moved. Please choose a new slot within 7 days. Your booking has not been lost.`,
    references: ({ appointmentId }) => ({ appointmentId }),
  },
  [NotificationType.RESCHEDULE_REMINDER]: {
    recipients: [NotificationRecipientRole.PATIENT],
    referenceFields: ['appointmentId'],
    title: 'Reschedule reminder',
    message: () =>
      'Reminder: you have 2 days left to choose a new schedule before your booking expires.',
    references: ({ appointmentId }) => ({ appointmentId }),
  },
  [NotificationType.QUEUE_STATUS_UPDATE]: {
    recipients: [
      NotificationRecipientRole.PATIENT,
      NotificationRecipientRole.STAFF,
    ],
    referenceFields: ['queueEntryId'],
    title: 'Queue status updated',
    staffTitle: 'Queue ticket updated',
    message: ({ ticketNumber, status }) =>
      `Ticket ${ticketNumber} status: ${status}.`,
    references: ({ queueEntryId }) => ({ queueEntryId }),
  },
  [NotificationType.APPROACHING_TURN]: {
    recipients: [
      NotificationRecipientRole.PATIENT,
      NotificationRecipientRole.STAFF,
    ],
    referenceFields: ['queueEntryId'],
    title: 'Your turn is approaching',
    staffTitle: 'Patient turn approaching',
    message: ({ ticketNumber }) =>
      `Ticket ${ticketNumber} is approaching its turn.`,
    staffMessage: ({ ticketNumber }) =>
      `Ticket ${ticketNumber} is next in line.`,
    references: ({ queueEntryId }) => ({ queueEntryId }),
  },
  [NotificationType.QUEUE_CALL]: {
    recipients: [NotificationRecipientRole.PATIENT],
    referenceFields: ['queueEntryId'],
    title: 'Your turn is here',
    message: ({ ticketNumber, roomNumber }) =>
      roomNumber
        ? `Ticket ${ticketNumber} is now called. Please proceed to ${roomNumber}.`
        : `Ticket ${ticketNumber} is now called. Please proceed to the counter.`,
    references: ({ queueEntryId }) => ({ queueEntryId }),
  },
  [NotificationType.ADMIN_ACCOUNT_EVENT]: {
    recipients: [NotificationRecipientRole.ADMIN],
    referenceFields: [],
    title: 'Account activity',
    message: ({ summary }) => summary,
    references: () => ({}),
  },
  [NotificationType.ADMIN_CLINIC_DISRUPTION]: {
    recipients: [NotificationRecipientRole.ADMIN],
    referenceFields: ['appointmentId', 'queueEntryId'],
    title: 'Clinic schedule alert',
    message: ({ summary }) => summary,
    references: ({ appointmentId, queueEntryId }) => ({
      ...(appointmentId !== undefined ? { appointmentId } : {}),
      ...(queueEntryId !== undefined ? { queueEntryId } : {}),
    }),
  },
  [NotificationType.ADMIN_SYSTEM_ALERT]: {
    recipients: [NotificationRecipientRole.ADMIN],
    referenceFields: [],
    title: 'System alert',
    message: ({ summary }) => summary,
    references: () => ({}),
  },
};

function buildPayloadForEvent<Type extends NotificationEventType>(
  event: {
    type: Type;
    context: NotificationContextByType[Type];
  },
  rule: NotificationEventRule<Type>,
  recipientRole: NotificationRecipientRole,
): NotificationPayload {
  const isClinicRole = recipientRole !== NotificationRecipientRole.PATIENT;
  const customTitle =
    'title' in event.context && typeof event.context.title === 'string'
      ? event.context.title
      : undefined;
  return {
    type: event.type,
    title:
      customTitle ??
      (isClinicRole && rule.staffTitle ? rule.staffTitle : rule.title),
    message:
      isClinicRole && rule.staffMessage
        ? rule.staffMessage(event.context)
        : rule.message(event.context),
    ...rule.references(event.context),
  };
}

export function buildNotificationPayload(
  event: NotificationEvent,
  recipientRole: NotificationRecipientRole = NotificationRecipientRole.PATIENT,
): NotificationPayload {
  switch (event.type) {
    case NotificationType.BOOKING_CONFIRMATION:
      return buildPayloadForEvent(
        event,
        NOTIFICATION_EVENT_RULES[event.type],
        recipientRole,
      );
    case NotificationType.BOOKING_CANCELLATION:
      return buildPayloadForEvent(
        event,
        NOTIFICATION_EVENT_RULES[event.type],
        recipientRole,
      );
    case NotificationType.BOOKING_RESCHEDULE:
      return buildPayloadForEvent(
        event,
        NOTIFICATION_EVENT_RULES[event.type],
        recipientRole,
      );
    case NotificationType.APPOINTMENT_DELAY:
    case NotificationType.NEEDS_RESCHEDULE:
    case NotificationType.RESCHEDULE_REMINDER:
      return buildPayloadForEvent(
        event,
        NOTIFICATION_EVENT_RULES[event.type],
        recipientRole,
      );
    case NotificationType.QUEUE_STATUS_UPDATE:
      return buildPayloadForEvent(
        event,
        NOTIFICATION_EVENT_RULES[event.type],
        recipientRole,
      );
    case NotificationType.APPROACHING_TURN:
      return buildPayloadForEvent(
        event,
        NOTIFICATION_EVENT_RULES[event.type],
        recipientRole,
      );
    case NotificationType.QUEUE_CALL:
      return buildPayloadForEvent(
        event,
        NOTIFICATION_EVENT_RULES[event.type],
        recipientRole,
      );
    case NotificationType.ADMIN_ACCOUNT_EVENT:
      return buildPayloadForEvent(
        event,
        NOTIFICATION_EVENT_RULES[event.type],
        recipientRole,
      );
    case NotificationType.ADMIN_CLINIC_DISRUPTION:
      return buildPayloadForEvent(
        event,
        NOTIFICATION_EVENT_RULES[event.type],
        recipientRole,
      );
    case NotificationType.ADMIN_SYSTEM_ALERT:
      return buildPayloadForEvent(
        event,
        NOTIFICATION_EVENT_RULES[event.type],
        recipientRole,
      );
    default: {
      const unreachableEvent: never = event;
      return unreachableEvent;
    }
  }
}

export function buildPasswordResetOtpEmail(
  code: string,
  expiryMinutes: number,
): { title: string; message: string } {
  return {
    title: 'Password Reset Verification Code',
    message: `Your ClinicQueue verification code is ${code}. It expires in ${expiryMinutes} minutes. Do not share this code with anyone.`,
  };
}

export function buildPasswordResetOtpSms(
  code: string,
  expiryMinutes: number,
): { title: string; message: string } {
  return {
    title: 'Password Reset Code',
    message: `Your code is ${code}. It expires in ${expiryMinutes} min. Do not share this code.`,
  };
}

export function buildEmailVerificationOtpEmail(
  code: string,
  expiryMinutes: number,
): { title: string; message: string } {
  return {
    title: 'Verify Your ClinicQueue Email',
    message: `Your ClinicQueue email verification code is ${code}. It expires in ${expiryMinutes} minutes. Do not share this code with anyone.`,
  };
}

export function buildEmailVerificationOtpSms(
  code: string,
  expiryMinutes: number,
): { title: string; message: string } {
  return {
    title: 'Account Verification Code',
    message: `Your code is ${code}. It expires in ${expiryMinutes} min. Do not share this code.`,
  };
}

export function buildPhoneChangeOtpSms(
  code: string,
  expiryMinutes: number,
): { title: string; message: string } {
  return {
    title: 'Phone Number Verification Code',
    message: `Your ClinicQueue code is ${code}. It expires in ${expiryMinutes} min. Do not share this code.`,
  };
}
