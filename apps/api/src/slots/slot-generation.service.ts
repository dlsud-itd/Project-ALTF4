import { Injectable } from '@nestjs/common';
import { AppointmentStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { DEFAULT_SLOT_CAPACITY } from '../common/clinic.constants';
import { getManilaCalendarDate } from '../common/is-slot-past.util';
import {
  buildDaySlots,
  ClinicHours,
  DEFAULT_CLINIC_HOURS,
  isValidClinicHours,
} from './clinic-hours.util';

const SETTINGS_ID = 1;

const SLOT_MINUTES = 30;
const DEFAULT_CAPACITY = DEFAULT_SLOT_CAPACITY;
// Calendar days after today that are filled automatically. Matches the two
// weeks listed on the staff schedule page.
const ROLLING_DAYS = 14;

// Philippine regular and special non-working days with no automatic slots.
// Movable holidays change yearly, so each new year has to be added here and in
// the web app's copy (core/utils/slot.util.ts).
export const HOLIDAYS: Readonly<Record<string, string>> = {
  '2026-01-01': "New Year's Day",
  '2026-02-17': 'Chinese New Year',
  '2026-03-20': "Eid'l Fitr",
  '2026-04-02': 'Maundy Thursday',
  '2026-04-03': 'Good Friday',
  '2026-04-04': 'Black Saturday',
  '2026-04-09': 'Araw ng Kagitingan',
  '2026-05-01': 'Labor Day',
  '2026-06-12': 'Independence Day',
  '2026-08-21': 'Ninoy Aquino Day',
  '2026-08-31': 'National Heroes Day',
  '2026-11-01': "All Saints' Day",
  '2026-11-02': "All Souls' Day",
  '2026-11-30': 'Bonifacio Day',
  '2026-12-08': 'Immaculate Conception',
  '2026-12-24': 'Christmas Eve',
  '2026-12-25': 'Christmas Day',
  '2026-12-30': 'Rizal Day',
  '2026-12-31': 'Last Day of the Year',
  '2027-01-01': "New Year's Day",
};

// Clinic hours in Asia/Manila time. Lunch 12:00-13:00 is not generated.
const DAILY_WINDOWS: readonly { start: string; end: string }[] = [
  { start: '08:00', end: '12:00' },
  { start: '13:00', end: '17:00' },
];

const toMinutes = (time: string): number => {
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
};

const toTime = (minutes: number): string =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

// Builds every half-hour slot between the start and end of a window.
const buildWindowSlots = (window: {
  start: string;
  end: string;
}): { startTime: string; endTime: string }[] => {
  const slots: { startTime: string; endTime: string }[] = [];
  for (
    let cursor = toMinutes(window.start);
    cursor + SLOT_MINUTES <= toMinutes(window.end);
    cursor += SLOT_MINUTES
  ) {
    slots.push({
      startTime: toTime(cursor),
      endTime: toTime(cursor + SLOT_MINUTES),
    });
  }
  return slots;
};

export const DEFAULT_DAY_SLOTS: readonly {
  startTime: string;
  endTime: string;
}[] = DAILY_WINDOWS.flatMap(buildWindowSlots);// Returns the weekdays (YYYY-MM-DD) from today through dayCount days ahead.
export const getUpcomingWeekdayDates = (
  dayCount: number = ROLLING_DAYS,
  now: Date = new Date(),
): string[] => {
  const dates: string[] = [];
  const cursor = new Date(`${getManilaCalendarDate(now)}T00:00:00.000Z`);

  for (let offset = 0; offset <= dayCount; offset += 1) {
    const weekday = cursor.getUTCDay();
    if (weekday !== 0 && weekday !== 6) {
      dates.push(cursor.toISOString().slice(0, 10));
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }

  return dates;
};

@Injectable()
export class SlotGenerationService {
  constructor(private readonly prisma: PrismaService) {}

  // Clinic hours are admin-editable; fall back to the defaults when the row is
  // missing or the stored values would generate an empty day.
  async getClinicHours(): Promise<ClinicHours> {
    if (!this.prisma.systemSetting?.findUnique) {
      return DEFAULT_CLINIC_HOURS;
    }

    const row = await this.prisma.systemSetting.findUnique({
      where: { id: SETTINGS_ID },
      select: {
        slotDurationMinutes: true,
        openingTime: true,
        closingTime: true,
        lunchStart: true,
        lunchEnd: true,
      },
    });
    if (!row) {
      return DEFAULT_CLINIC_HOURS;
    }

    const hours: ClinicHours = {
      slotDurationMinutes: row.slotDurationMinutes,
      openingTime: row.openingTime,
      closingTime: row.closingTime,
      lunchStart: row.lunchStart,
      lunchEnd: row.lunchEnd,
    };
    return isValidClinicHours(hours) ? hours : DEFAULT_CLINIC_HOURS;
  }

  // Fills each weekday in the window with the configured slots, around any that
  // already exist. Existing rows are never modified, so staff blocks and
  // manually added slots survive regeneration.
  async ensureUpcomingSlots(
    dayCount: number = ROLLING_DAYS,
    now: Date = new Date(),
  ) {
    const dates = getUpcomingWeekdayDates(dayCount, now).filter(
      (date) => !(date in HOLIDAYS),
    );
    const hours = await this.getClinicHours();
    return this.fillDates(dates, hours);
  }

  // Rebuilds slots from `fromDate` onward with the given hours. A slot with any
  // booking record is never deleted, because deleting it would delete the
  // record too. New slots are added around the ones still booked.
  async regenerateFrom(
    fromDate: string,
    dayCount: number = ROLLING_DAYS,
    now: Date = new Date(),
  ) {
    const hours = await this.getClinicHours();
    const dates = getUpcomingWeekdayDates(dayCount, now)
      .filter((date) => !(date in HOLIDAYS))
      .filter((date) => date >= fromDate);

    const clinicDates = dates.map((date) => new Date(`${date}T00:00:00.000Z`));
    const removed = await this.prisma.clinicSlot.deleteMany({
      where: { clinicDate: { in: clinicDates }, appointments: { none: {} } },
    });

    const retiredIds = await this.retireUnbookedSlots(clinicDates, hours);
    const result = await this.fillDates(dates, hours, retiredIds);
    return { ...result, replaced: removed.count, hours };
  }

  // Slots on or after `fromDate` that already hold a booking, so the caller can
  // warn about what regeneration would cancel.
  async findBookedSlotsFrom(fromDate: string) {
    return this.prisma.clinicSlot.findMany({
      where: {
        clinicDate: { gte: new Date(`${fromDate}T00:00:00.000Z`) },
        appointments: { some: { status: AppointmentStatus.BOOKED } },
      },
      select: {
        id: true,
        clinicDate: true,
        startTime: true,
        endTime: true,
        appointments: {
          where: { status: AppointmentStatus.BOOKED },
          select: { id: true, patientId: true },
        },
      },
      orderBy: [{ clinicDate: 'asc' }, { startTime: 'asc' }],
    });
  }

  // Kept slots with only past booking records stay open when they fit the new
  // hours. The others are closed, and their ids are returned so new slots can
  // be created over them.
  private async retireUnbookedSlots(
    clinicDates: Date[],
    hours: ClinicHours,
  ): Promise<Set<number>> {
    const kept = await this.prisma.clinicSlot.findMany({
      where: {
        clinicDate: { in: clinicDates },
        appointments: { none: { status: AppointmentStatus.BOOKED } },
      },
      select: { id: true, startTime: true, endTime: true },
    });
    const daySlots = buildDaySlots(hours);
    const fits = (slot: { startTime: string; endTime: string }): boolean =>
      daySlots.some(
        (next) =>
          next.startTime === slot.startTime && next.endTime === slot.endTime,
      );

    const setBookable = async (ids: number[], isBookable: boolean) => {
      if (ids.length === 0) return;
      await this.prisma.clinicSlot.updateMany({
        where: { id: { in: ids } },
        data: { isBookable },
      });
    };
    const retired = kept.filter((slot) => !fits(slot)).map((slot) => slot.id);
    await setBookable(kept.filter(fits).map((slot) => slot.id), true);
    await setBookable(retired, false);
    return new Set(retired);
  }

  private async fillDates(
    dates: readonly string[],
    hours: ClinicHours,
    ignoredIds: ReadonlySet<number> = new Set(),
  ) {
    const daySlots = buildDaySlots(hours);
    const existing = await this.prisma.clinicSlot.findMany({
      where: {
        clinicDate: {
          in: dates.map((date) => new Date(`${date}T00:00:00.000Z`)),
        },
      },
      select: { id: true, clinicDate: true, startTime: true, endTime: true },
    });

    // A slot is left out if it overlaps one already on that date.
    const isTaken = (
      date: string,
      candidate: { startTime: string; endTime: string },
    ): boolean =>
      existing.some(
        (slot) =>
          !ignoredIds.has(slot.id) &&
          slot.clinicDate.toISOString().slice(0, 10) === date &&
          slot.startTime < candidate.endTime &&
          slot.endTime > candidate.startTime,
      );

    const rows = dates.flatMap((date) =>
      daySlots.filter((slot) => !isTaken(date, slot)).map((slot) => ({
        clinicDate: new Date(`${date}T00:00:00.000Z`),
        startTime: slot.startTime,
        endTime: slot.endTime,
        capacity: DEFAULT_CAPACITY,
        isBookable: true,
      })),
    );

    if (rows.length === 0) {
      return { generated: 0, days: dates.length };
    }

    await this.prisma.clinicSlot.createMany({
      data: rows,
      skipDuplicates: true,
    });

    return { generated: rows.length, days: dates.length };
  }
}
