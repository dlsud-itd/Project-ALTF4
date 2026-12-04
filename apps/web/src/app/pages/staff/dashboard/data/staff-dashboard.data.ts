import { AppointmentDisplayStatus } from '@core/models';

export type AppointmentTagSeverity =
  'info' | 'success' | 'secondary' | 'danger' | 'warn';

export type StaffAppointmentRow = {
  id: number;
  patientName: string;
  // The reserved queue ticket; only sent while the slot is still ahead.
  ticketNumber?: string | null;
  clinicDate: string;
  startTime: string;
  endTime: string;
  status: AppointmentDisplayStatus;
};

const TIME_SEPARATOR = ':';
const TIME_RANGE_SEPARATOR = ' to ';
const HOURS_PER_DAY = 24;
const NOON_HOUR = 12;

export const dateDisplayFormat = 'EEE, MMM d';

const APPOINTMENT_STATUS_LABELS: Record<AppointmentDisplayStatus, string> = {
  BOOKED: 'Booked',
  NEEDS_RESCHEDULE: 'Needs Reschedule',
  RESCHEDULED: 'Rescheduled',
  CANCELLED: 'Cancelled',
  COMPLETED: 'Completed',
  NO_SHOW: 'No-show',
  EXPIRED: 'Expired',
};

const APPOINTMENT_STATUS_SEVERITIES: Record<
  AppointmentDisplayStatus,
  AppointmentTagSeverity
> = {
  BOOKED: 'info',
  NEEDS_RESCHEDULE: 'warn',
  RESCHEDULED: 'info',
  CANCELLED: 'danger',
  COMPLETED: 'success',
  NO_SHOW: 'secondary',
  EXPIRED: 'warn',
};

function formatTime12h(time: string): string {
  const [hourText, minuteText] = time.split(TIME_SEPARATOR);
  const hour = Number(hourText) % HOURS_PER_DAY;
  const suffix = hour >= NOON_HOUR ? 'PM' : 'AM';
  const displayHour = hour % NOON_HOUR === 0 ? NOON_HOUR : hour % NOON_HOUR;
  return `${displayHour}${TIME_SEPARATOR}${minuteText} ${suffix}`;
}

export function appointmentStatusLabel(status: AppointmentDisplayStatus): string {
  return APPOINTMENT_STATUS_LABELS[status];
}

export function appointmentStatusSeverity(
  status: AppointmentDisplayStatus,
): AppointmentTagSeverity {
  return APPOINTMENT_STATUS_SEVERITIES[status];
}

export function appointmentTimeRange(row: StaffAppointmentRow): string {
  return (
    formatTime12h(row.startTime) +
    TIME_RANGE_SEPARATOR +
    formatTime12h(row.endTime)
  );
}
