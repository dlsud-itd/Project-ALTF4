import { createHmac, timingSafeEqual } from 'crypto';
import { NotFoundException } from '@nestjs/common';
import { getManilaDateTime } from '../../common/is-slot-past.util';

const CODE_LENGTH = 20;

// The code is worked out from the date and the server secret, so it changes at
// midnight (Manila) and nothing has to be stored.
const codeFor = (date: string): string =>
  createHmac(
    'sha256',
    process.env.JWT_SECRET || 'clinicqueue-dev-secret-key-change-in-production',
  )
    .update(`walk-in-qr:${date}`)
    .digest('hex')
    .slice(0, CODE_LENGTH);

export const getTodayWalkInCode = (now: Date = new Date()) => {
  const date = getManilaDateTime(now).slice(0, 10);
  return { code: codeFor(date), clinic_date: date };
};

export const assertTodayWalkInCode = (code: string, now: Date = new Date()) => {
  const today = getTodayWalkInCode(now);
  const given = Buffer.from(code);
  const expected = Buffer.from(today.code);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    throw new NotFoundException({
      code: 'INVALID_WALK_IN_CODE',
      message:
        "This QR code is no longer valid. Please scan today's code at the clinic.",
    });
  }
  return today;
};
