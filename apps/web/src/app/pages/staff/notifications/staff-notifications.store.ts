import { Injectable, inject } from '@angular/core';
import { NotificationType } from '@core/models/notification.models';
import { StaffNotificationsService } from '@core/services';
import { UserNotificationsStoreBase } from '@core/services/user-notifications-store.base';

export type StaffNotificationTagSeverity = 'info' | 'warn' | 'secondary';

const TYPE_SEVERITIES: Record<NotificationType, StaffNotificationTagSeverity> = {
  BOOKING_CONFIRMATION: 'info',
  BOOKING_CANCELLATION: 'info',
  BOOKING_RESCHEDULE: 'info',
  QUEUE_STATUS_UPDATE: 'warn',
  APPROACHING_TURN: 'warn',
  QUEUE_CALL: 'warn',
  APPOINTMENT_REMINDER: 'info',
  GENERAL: 'secondary',
};

const STAFF_TYPE_ROUTES: Record<NotificationType, string | null> = {
  BOOKING_CONFIRMATION: '/staff/schedule',
  BOOKING_CANCELLATION: '/staff/schedule',
  BOOKING_RESCHEDULE: '/staff/schedule',
  QUEUE_STATUS_UPDATE: '/staff/dashboard',
  APPROACHING_TURN: '/staff/dashboard',
  QUEUE_CALL: '/staff/dashboard',
  APPOINTMENT_REMINDER: '/staff/schedule',
  GENERAL: null,
};

const ADMIN_TYPE_ROUTES: Record<NotificationType, string | null> = {
  BOOKING_CONFIRMATION: '/admin/appointments',
  BOOKING_CANCELLATION: '/admin/appointments',
  BOOKING_RESCHEDULE: '/admin/appointments',
  QUEUE_STATUS_UPDATE: '/staff/dashboard',
  APPROACHING_TURN: '/staff/dashboard',
  QUEUE_CALL: '/staff/dashboard',
  APPOINTMENT_REMINDER: '/admin/appointments',
  GENERAL: null,
};

const TYPE_LINK_LABELS: Record<NotificationType, string> = {
  BOOKING_CONFIRMATION: 'View schedule',
  BOOKING_CANCELLATION: 'View schedule',
  BOOKING_RESCHEDULE: 'View schedule',
  QUEUE_STATUS_UPDATE: 'View queue',
  APPROACHING_TURN: 'View queue',
  QUEUE_CALL: 'View queue',
  APPOINTMENT_REMINDER: 'View schedule',
  GENERAL: '',
};

const ADMIN_LINK_LABELS: Record<NotificationType, string> = {
  ...TYPE_LINK_LABELS,
  BOOKING_CONFIRMATION: 'View appointments',
  BOOKING_CANCELLATION: 'View appointments',
  BOOKING_RESCHEDULE: 'View appointments',
  APPOINTMENT_REMINDER: 'View appointments',
};

export const staffNotificationTypeSeverity = (
  type: NotificationType,
): StaffNotificationTagSeverity => TYPE_SEVERITIES[type];

export const staffNotificationRoute = (
  type: NotificationType,
  role?: string | null,
): string | null =>
  role?.toUpperCase() === 'ADMIN'
    ? ADMIN_TYPE_ROUTES[type]
    : STAFF_TYPE_ROUTES[type];

export const staffNotificationLinkLabel = (
  type: NotificationType,
  role?: string | null,
): string =>
  role?.toUpperCase() === 'ADMIN'
    ? ADMIN_LINK_LABELS[type]
    : TYPE_LINK_LABELS[type];

@Injectable({ providedIn: 'root' })
export class StaffNotificationsStore extends UserNotificationsStoreBase {
  constructor() {
    super(inject(StaffNotificationsService), ['STAFF', 'ADMIN']);
  }
}
