import { Injectable, inject } from '@angular/core';
import { NotificationType } from '@core/models/notification.models';
import { NotificationsService } from '@core/services';
import { UserNotificationsStoreBase } from '@core/services/user-notifications-store.base';

export type NotificationTagSeverity = 'info' | 'warn' | 'secondary';

const TYPE_SEVERITIES: Record<NotificationType, NotificationTagSeverity> = {
  BOOKING_CONFIRMATION: 'info',
  BOOKING_CANCELLATION: 'info',
  BOOKING_RESCHEDULE: 'info',
  QUEUE_STATUS_UPDATE: 'warn',
  APPROACHING_TURN: 'warn',
  QUEUE_CALL: 'warn',
  APPOINTMENT_REMINDER: 'info',
  ADMIN_ACCOUNT_EVENT: 'info',
  ADMIN_CLINIC_DISRUPTION: 'warn',
  ADMIN_SYSTEM_ALERT: 'warn',
  GENERAL: 'secondary',
};

const TYPE_ROUTES: Record<NotificationType, string | null> = {
  BOOKING_CONFIRMATION: '/patient/bookings',
  BOOKING_CANCELLATION: '/patient/bookings',
  BOOKING_RESCHEDULE: '/patient/bookings',
  QUEUE_STATUS_UPDATE: '/patient/queue',
  APPROACHING_TURN: '/patient/queue',
  QUEUE_CALL: '/patient/queue',
  APPOINTMENT_REMINDER: '/patient/bookings',
  ADMIN_ACCOUNT_EVENT: null,
  ADMIN_CLINIC_DISRUPTION: null,
  ADMIN_SYSTEM_ALERT: null,
  GENERAL: null,
};

const TYPE_LINK_LABELS: Record<NotificationType, string> = {
  BOOKING_CONFIRMATION: 'View booking history',
  BOOKING_CANCELLATION: 'View booking history',
  BOOKING_RESCHEDULE: 'View booking history',
  QUEUE_STATUS_UPDATE: 'View queue',
  APPROACHING_TURN: 'View queue',
  QUEUE_CALL: 'View queue',
  APPOINTMENT_REMINDER: 'View booking history',
  ADMIN_ACCOUNT_EVENT: '',
  ADMIN_CLINIC_DISRUPTION: '',
  ADMIN_SYSTEM_ALERT: '',
  GENERAL: '',
};

export const notificationTypeSeverity = (
  type: NotificationType,
): NotificationTagSeverity => TYPE_SEVERITIES[type];

export const notificationRoute = (type: NotificationType): string | null =>
  TYPE_ROUTES[type];

export const notificationLinkLabel = (type: NotificationType): string =>
  TYPE_LINK_LABELS[type];

@Injectable({ providedIn: 'root' })
export class PatientNotificationsStore extends UserNotificationsStoreBase {
  constructor() {
    super(inject(NotificationsService), ['PATIENT']);
  }
}
