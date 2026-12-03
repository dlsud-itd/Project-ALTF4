import { QueueStatus } from '../models';
import { AppointmentStatus } from '../models/appointment.models';

export const PATIENT_APPOINTMENTS_REFRESH_INTERVAL_MS = 15_000;

export const PASSWORD_MIN_LENGTH = 8;
// Each kind of character a password must contain.
const PASSWORD_CHARACTER_RULES = [
  { label: 'an uppercase letter', pattern: /[A-Z]/ },
  { label: 'a lowercase letter', pattern: /[a-z]/ },
  { label: 'a number', pattern: /\d/ },
  { label: 'a special character', pattern: /[^A-Za-z0-9\s]/ },
];
export const PASSWORD_STRENGTH_PATTERN = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9\s]).*$/;

/** Names only the kinds of character the password still lacks. */
export function missingPasswordMessage(password: string): string {
  const missing = PASSWORD_CHARACTER_RULES
    .filter((rule) => !rule.pattern.test(password))
    .map((rule) => rule.label);
  if (!missing.length) {
    return '';
  }
  const last = missing.pop();
  return missing.length ? `Include ${missing.join(', ')} and ${last}.` : `Include ${last}.`;
}
export const PASSWORD_MAX_LENGTH = 64;
export const PASSWORD_RESET_OTP_LENGTH = 6;
export const PASSWORD_RESET_RESEND_COOLDOWN_SECONDS = 60;

export const CLINIC_OPENING_TIME = '08:00';
export const CLINIC_OPENING_MESSAGE =
  'Clinic opens at 8:00 AM. Please book an appointment online or come back at 8:00 AM.';
export const SLOT_BOUNDARY_MINUTES = 30;

export const ACTIVE_APPOINTMENT_STATUSES: readonly AppointmentStatus[] = [
  'BOOKED',
];

export const ACTIVE_QUEUE_STATUSES: readonly QueueStatus[] = [
  QueueStatus.WAITING,
  QueueStatus.CALLED,
  QueueStatus.IN_CONSULTATION,
];
