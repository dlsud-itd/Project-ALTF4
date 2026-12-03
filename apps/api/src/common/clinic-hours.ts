import { AppointmentStatus } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import {
  DEFAULT_CLINIC_HOURS,
  openWindows,
  type ClinicHours,
} from '../slots/clinic-hours.util';
import {
  HOLIDAYS,
  SlotGenerationService,
} from '../slots/slot-generation.service';
import { getManilaDateTime } from './is-slot-past.util';

type TimeRange = { startTime: string; endTime: string };

const isWithin = (time: string, range: TimeRange): boolean =>
  time >= range.startTime && time < range.endTime;

const toClock = (minutes: number): string =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

export const toTwelveHour = (time: string): string => {
  const [hour, minute] = time.split(':').map(Number);
  return `${hour % 12 || 12}:${String(minute).padStart(2, '0')} ${hour < 12 ? 'AM' : 'PM'}`;
};

// The hours set by the administrator, or the default ones.
export const findClinicHours = (prisma: PrismaService): Promise<ClinicHours> =>
  new SlotGenerationService(prisma).getClinicHours();

// Why patients cannot be called right now (Manila time), or null when the
// clinic is open. A booked slot opens a weekend or holiday for the day, and
// also covers its own hours outside the usual ones. Lunch is always closed.
export const getClinicClosedReason = (
  bookedSlots: readonly TimeRange[],
  now: Date = new Date(),
  hours: ClinicHours = DEFAULT_CLINIC_HOURS,
): string | null => {
  const [date, clock] = getManilaDateTime(now).split('T');
  const time = clock.slice(0, 5);

  const windows: TimeRange[] = openWindows(hours).map((window) => ({
    startTime: toClock(window.start),
    endTime: toClock(window.end),
  }));
  const lunch =
    windows.length > 1
      ? { startTime: windows[0].endTime, endTime: windows[1].startTime }
      : null;
  const describe = (range: TimeRange): string =>
    `${toTwelveHour(range.startTime)} to ${toTwelveHour(range.endTime)}`;

  if (lunch && isWithin(time, lunch)) {
    return `The clinic is closed for lunch (${describe(lunch)}).`;
  }
  if (bookedSlots.some((slot) => isWithin(time, slot))) {
    return null;
  }

  const weekday = new Date(`${date}T00:00:00.000Z`).getUTCDay();
  const isRegularDay = weekday !== 0 && weekday !== 6 && !(date in HOLIDAYS);
  if (!isRegularDay && bookedSlots.length === 0) {
    return 'The clinic is closed today.';
  }
  return windows.some((window) => isWithin(time, window))
    ? null
    : `It is outside clinic hours (${windows.map(describe).join(' and ')}).`;
};

// Looks up today's booked slots, then applies the rules above. Finished visits
// still count, so a booked day stays open after its patients are seen.
export const findClinicClosedReason = async (
  prisma: PrismaService,
  now: Date = new Date(),
): Promise<string | null> => {
  const today = getManilaDateTime(now).slice(0, 10);
  const appointments = await prisma.appointment.findMany({
    where: {
      status: { not: AppointmentStatus.CANCELLED },
      slot: { clinicDate: new Date(`${today}T00:00:00.000Z`) },
    },
    select: { slot: { select: { startTime: true, endTime: true } } },
  });
  return getClinicClosedReason(
    appointments.map((appointment) => appointment.slot),
    now,
    await findClinicHours(prisma),
  );
};

// The closing time set by the administrator, or the default one.
export const findClosingTime = async (prisma: PrismaService): Promise<string> =>
  (await findClinicHours(prisma)).closingTime;

export type WalkInClosure = {
  code: 'CLINIC_NOT_OPEN_YET' | 'CLINIC_CLOSED';
  message: string;
};

// Why a walk-in cannot be registered now (Manila time), or null during the day.
export const findWalkInClosedReason = async (
  prisma: PrismaService,
  now: Date = new Date(),
): Promise<WalkInClosure | null> => {
  const { openingTime, closingTime } = await findClinicHours(prisma);
  const time = getManilaDateTime(now).slice(11, 16);
  if (time < openingTime) {
    const opens = toTwelveHour(openingTime);
    return {
      code: 'CLINIC_NOT_OPEN_YET',
      message: `Clinic opens at ${opens}. Please book an appointment online or come back at ${opens}.`,
    };
  }
  if (time >= closingTime) {
    return {
      code: 'CLINIC_CLOSED',
      message: `Walk-ins are closed for today. The clinic closes at ${toTwelveHour(closingTime)}.`,
    };
  }
  return null;
};
