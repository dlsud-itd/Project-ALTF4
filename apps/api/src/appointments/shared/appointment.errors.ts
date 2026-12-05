import { ConflictException } from '@nestjs/common';

export const APPOINTMENT_ERROR_CODES = {
  SLOT_UNAVAILABLE: 'SLOT_UNAVAILABLE',
  MAX_ACTIVE_BOOKINGS: 'MAX_ACTIVE_BOOKINGS',
  DUPLICATE_SLOT_BOOKING: 'DUPLICATE_SLOT_BOOKING',
  DUPLICATE_TIME_BOOKING: 'DUPLICATE_TIME_BOOKING',
  DUPLICATE_DAY_BOOKING: 'DUPLICATE_DAY_BOOKING',
} as const;

export class SlotUnavailableError extends ConflictException {
  constructor(
    message = 'This slot is no longer available or was just filled. Please select another slot.',
  ) {
    super({
      code: APPOINTMENT_ERROR_CODES.SLOT_UNAVAILABLE,
      message,
    });
  }
}

export class DuplicateBookingError extends ConflictException {
  constructor(code: string, message: string) {
    super({ code, message });
  }
}
