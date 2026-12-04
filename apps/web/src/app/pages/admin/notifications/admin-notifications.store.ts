import { Injectable, inject } from '@angular/core';
import { NotificationType } from '@core/models/notification.models';
import { AdminNotificationsService } from '@core/services';
import { UserNotificationsStoreBase } from '@core/services/user-notifications-store.base';

export type AdminNotificationTagSeverity = 'info' | 'warn' | 'secondary' | 'danger';

const TYPE_SEVERITIES: Record<NotificationType, AdminNotificationTagSeverity> = {
  BOOKING_CONFIRMATION: 'info',
  BOOKING_CANCELLATION: 'info',
  BOOKING_RESCHEDULE: 'info',
  APPOINTMENT_DELAY: 'warn',
  NEEDS_RESCHEDULE: 'warn',
  RESCHEDULE_REMINDER: 'warn',
  QUEUE_STATUS_UPDATE: 'info',
  APPROACHING_TURN: 'warn',
  QUEUE_CALL: 'info',
  APPOINTMENT_REMINDER: 'info',
  ADMIN_ACCOUNT_EVENT: 'info',
  ADMIN_CLINIC_DISRUPTION: 'warn',
  ADMIN_SYSTEM_ALERT: 'danger',
  GENERAL: 'secondary',
};

const TYPE_ROUTES: Record<NotificationType, string | null> = {
  BOOKING_CONFIRMATION: '/admin/appointments',
  BOOKING_CANCELLATION: '/admin/appointments',
  BOOKING_RESCHEDULE: '/admin/appointments',
  APPOINTMENT_DELAY: '/admin/appointments',
  NEEDS_RESCHEDULE: '/admin/appointments',
  RESCHEDULE_REMINDER: '/admin/appointments',
  QUEUE_STATUS_UPDATE: '/admin/dashboard',
  APPROACHING_TURN: '/admin/dashboard',
  QUEUE_CALL: '/admin/dashboard',
  APPOINTMENT_REMINDER: '/admin/appointments',
  ADMIN_ACCOUNT_EVENT: '/admin/users',
  ADMIN_CLINIC_DISRUPTION: '/admin/appointments',
  ADMIN_SYSTEM_ALERT: '/admin/audit-logs',
  GENERAL: '/admin/dashboard',
};

const TYPE_LINK_LABELS: Record<NotificationType, string> = {
  BOOKING_CONFIRMATION: 'View appointments',
  BOOKING_CANCELLATION: 'View appointments',
  BOOKING_RESCHEDULE: 'View appointments',
  APPOINTMENT_DELAY: 'View appointments',
  NEEDS_RESCHEDULE: 'View appointments',
  RESCHEDULE_REMINDER: 'View appointments',
  QUEUE_STATUS_UPDATE: 'View overview',
  APPROACHING_TURN: 'View overview',
  QUEUE_CALL: 'View overview',
  APPOINTMENT_REMINDER: 'View appointments',
  ADMIN_ACCOUNT_EVENT: 'Manage users',
  ADMIN_CLINIC_DISRUPTION: 'View appointments',
  ADMIN_SYSTEM_ALERT: 'View audit logs',
  GENERAL: 'View overview',
};

export const adminNotificationTypeSeverity = (
  type: NotificationType,
): AdminNotificationTagSeverity => TYPE_SEVERITIES[type];

export const adminNotificationRoute = (
  type: NotificationType,
): string | null => TYPE_ROUTES[type];

export const adminNotificationLinkLabel = (type: NotificationType): string =>
  TYPE_LINK_LABELS[type];

@Injectable({ providedIn: 'root' })
export class AdminNotificationsStore extends UserNotificationsStoreBase {
  constructor() {
    super(inject(AdminNotificationsService), ['ADMIN']);
  }
}
