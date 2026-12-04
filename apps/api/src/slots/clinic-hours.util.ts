export type ClinicHours = {
  slotDurationMinutes: number;
  openingTime: string;
  closingTime: string;
  lunchStart: string | null;
  lunchEnd: string | null;
};

export type GeneratedSlot = {
  startTime: string;
  endTime: string;
};

export const DEFAULT_CLINIC_HOURS: ClinicHours = {
  slotDurationMinutes: 30,
  openingTime: '08:00',
  closingTime: '17:00',
  lunchStart: '12:00',
  lunchEnd: '13:00',
};

export const MIN_SLOT_MINUTES = 5;
export const MAX_SLOT_MINUTES = 90;

const toMinutes = (time: string): number => {
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
};

const toTime = (minutes: number): string =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

// Minutes the clinic is open before lunch and again after it. A lunch window
// that is missing or inverted leaves a single unbroken session.
export const openWindows = (
  hours: ClinicHours,
): { start: number; end: number }[] => {
  const opening = toMinutes(hours.openingTime);
  const closing = toMinutes(hours.closingTime);
  if (!hours.lunchStart || !hours.lunchEnd) {
    return [{ start: opening, end: closing }];
  }

  const lunchStart = toMinutes(hours.lunchStart);
  const lunchEnd = toMinutes(hours.lunchEnd);
  if (lunchEnd <= lunchStart || lunchStart <= opening || lunchEnd >= closing) {
    return [{ start: opening, end: closing }];
  }

  return [
    { start: opening, end: lunchStart },
    { start: lunchEnd, end: closing },
  ];
};

/**
 * Splits each open window into slots of the configured length.
 *
 * A window that does not divide evenly keeps its remainder as a final, shorter
 * slot so nothing past opening hours is left unbookable, and no slot runs past
 * closing time.
 */
export const buildDaySlots = (hours: ClinicHours): GeneratedSlot[] => {
  const duration = Math.max(1, hours.slotDurationMinutes);
  const slots: GeneratedSlot[] = [];

  for (const window of openWindows(hours)) {
    for (
      let cursor = window.start;
      cursor < window.end;
      cursor += duration
    ) {
      const end = Math.min(cursor + duration, window.end);
      slots.push({ startTime: toTime(cursor), endTime: toTime(end) });
    }
  }

  return slots;
};

// Accepts only times the clinic could realistically use, so a stored setting
// can never produce a day with no slots.
export const isValidClinicHours = (hours: ClinicHours): boolean => {
  const time = /^([01]\d|2[0-3]):[0-5]\d$/;
  if (
    !Number.isInteger(hours.slotDurationMinutes) ||
    hours.slotDurationMinutes < MIN_SLOT_MINUTES ||
    hours.slotDurationMinutes > MAX_SLOT_MINUTES ||
    !time.test(hours.openingTime) ||
    !time.test(hours.closingTime)
  ) {
    return false;
  }

  const opening = toMinutes(hours.openingTime);
  const closing = toMinutes(hours.closingTime);
  if (closing <= opening) {
    return false;
  }

  if (hours.lunchStart && hours.lunchEnd) {
    if (!time.test(hours.lunchStart) || !time.test(hours.lunchEnd)) {
      return false;
    }
    const lunchStart = toMinutes(hours.lunchStart);
    const lunchEnd = toMinutes(hours.lunchEnd);
    // Lunch must sit strictly inside opening hours and have positive length.
    if (lunchEnd <= lunchStart || lunchStart <= opening || lunchEnd >= closing) {
      return false;
    }
  }

  // A window shorter than one slot would generate nothing.
  return closing - opening >= hours.slotDurationMinutes;
};

const toClock = (time: string): string => {
  const [hours, minutes] = time.split(':').map(Number);
  const suffix = hours >= 12 ? 'PM' : 'AM';
  return `${hours % 12 || 12}:${String(minutes).padStart(2, '0')} ${suffix}`;
};

// Why a hand-made slot does not fit the clinic hours, or null when it does. A
// shorter slot is allowed only where it ends a session, as generated ones do.
export const getSlotTimeError = (
  startTime: string,
  endTime: string,
  hours: ClinicHours,
): string | null => {
  const start = toMinutes(startTime);
  const end = toMinutes(endTime);
  const windows = openWindows(hours);
  const session = windows.find((w) => start >= w.start && end <= w.end);
  if (!session) {
    const open = windows
      .map((w) => `${toClock(toTime(w.start))} to ${toClock(toTime(w.end))}`)
      .join(' and ');
    return `Slots must be within clinic hours: ${open}.`;
  }

  const length = end - start;
  const duration = hours.slotDurationMinutes;
  return length === duration || (length < duration && end === session.end)
    ? null
    : `Each slot must be ${duration} minutes long.`;
};
