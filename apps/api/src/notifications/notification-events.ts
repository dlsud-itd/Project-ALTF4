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

export interface NotificationContextByType {
  [NotificationType.BOOKING_CONFIRMATION]: AppointmentNotificationContext;
  [NotificationType.BOOKING_CANCELLATION]: AppointmentNotificationContext;
  [NotificationType.BOOKING_RESCHEDULE]: AppointmentNotificationContext;
  [NotificationType.QUEUE_STATUS_UPDATE]: QueueNotificationContext;
  [NotificationType.APPROACHING_TURN]: ApproachingTurnContext;
  [NotificationType.QUEUE_CALL]: QueueCallContext;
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
    staffTitle: 'Patient booking cancelled',
    message: ({ appointmentDate, appointmentTime }) =>
      `The appointment scheduled for ${appointmentDate} at ${appointmentTime} was cancelled.`,
    staffMessage: ({ appointmentDate, appointmentTime }) =>
      `A patient cancelled the appointment for ${appointmentDate} at ${appointmentTime}.`,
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
  return {
    type: event.type,
    title: isClinicRole && rule.staffTitle ? rule.staffTitle : rule.title,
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

export function buildEmailVerificationOtpEmail(
  code: string,
  expiryMinutes: number,
): { title: string; message: string } {
  return {
    title: 'Verify Your ClinicQueue Email',
    message: `Your ClinicQueue email verification code is ${code}. It expires in ${expiryMinutes} minutes. Do not share this code with anyone.`,
  };
}
