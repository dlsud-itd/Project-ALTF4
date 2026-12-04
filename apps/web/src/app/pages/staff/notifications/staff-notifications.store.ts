import { Injectable, inject } from '@angular/core';
import { NotificationType } from '@core/models/notification.models';
import { StaffNotificationsService } from '@core/services';
import { UserNotificationsStoreBase } from '@core/services/user-notifications-store.base';

export type StaffNotificationTagSeverity = 'info' | 'warn' | 'secondary';

const TYPE_SEVERITIES: Record<NotificationType, StaffNotificationTagSeverity> = {
  BOOKING_CONFIRMATION: 'info',
  BOOKING_CANCELLATION: 'info',
  BOOKING_RESCHEDULE: 'info',
  APPOINTMENT_DELAY: 'warn',
  NEEDS_RESCHEDULE: 'warn',
  RESCHEDULE_REMINDER: 'warn',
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
  BOOKING_CONFIRMATION: '/staff/schedule',
  BOOKING_CANCELLATION: '/staff/schedule',
  BOOKING_RESCHEDULE: '/staff/schedule',
  APPOINTMENT_DELAY: '/staff/dashboard',
  NEEDS_RESCHEDULE: '/staff/dashboard',
  RESCHEDULE_REMINDER: '/staff/dashboard',
  QUEUE_STATUS_UPDATE: '/staff/dashboard',
  APPROACHING_TURN: '/staff/dashboard',
  QUEUE_CALL: '/staff/dashboard',
  APPOINTMENT_REMINDER: '/staff/schedule',
  ADMIN_ACCOUNT_EVENT: null,
  ADMIN_CLINIC_DISRUPTION: null,
  ADMIN_SYSTEM_ALERT: null,
  GENERAL: null,
};

const TYPE_LINK_LABELS: Record<NotificationType, string> = {
  BOOKING_CONFIRMATION: 'View schedule',
  BOOKING_CANCELLATION: 'View schedule',
  BOOKING_RESCHEDULE: 'View schedule',
  APPOINTMENT_DELAY: 'View queue',
  NEEDS_RESCHEDULE: 'View queue',
  RESCHEDULE_REMINDER: 'View queue',
  QUEUE_STATUS_UPDATE: 'View queue',
  APPROACHING_TURN: 'View queue',
  QUEUE_CALL: 'View queue',
  APPOINTMENT_REMINDER: 'View schedule',
  ADMIN_ACCOUNT_EVENT: '',
  ADMIN_CLINIC_DISRUPTION: '',
  ADMIN_SYSTEM_ALERT: '',
  GENERAL: '',
};

export const staffNotificationTypeSeverity = (
  type: NotificationType,
): StaffNotificationTagSeverity => TYPE_SEVERITIES[type];

export const staffNotificationRoute = (
  type: NotificationType,
  _role?: string,
): string | null => TYPE_ROUTES[type];

export const staffNotificationLinkLabel = (
  type: NotificationType,
  _role?: string,
): string => TYPE_LINK_LABELS[type];

@Injectable({ providedIn: 'root' })
export class StaffNotificationsStore extends UserNotificationsStoreBase {
  constructor() {
    super(inject(StaffNotificationsService), ['STAFF']);
  }
}
