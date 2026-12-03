import {
  buildDaySlots,
  ClinicHours,
  DEFAULT_CLINIC_HOURS,
  isValidClinicHours,
} from './clinic-hours.util';

const hours = (overrides: Partial<ClinicHours> = {}): ClinicHours => ({
  ...DEFAULT_CLINIC_HOURS,
  ...overrides,
});

describe('buildDaySlots', () => {
  it('splits the default day into half-hour slots around lunch', () => {
    const slots = buildDaySlots(hours());

    expect(slots.length).toBe(16);
    expect(slots[0]).toEqual({ startTime: '08:00', endTime: '08:30' });
    expect(slots.at(-1)).toEqual({ startTime: '16:30', endTime: '17:00' });
    expect(slots.map((slot) => slot.startTime)).not.toContain('12:00');
  });

  it('honours a 45 minute duration', () => {
    const slots = buildDaySlots(hours({ slotDurationMinutes: 45 }));

    expect(slots[0]).toEqual({ startTime: '08:00', endTime: '08:45' });
    // 08:00-12:00 gives 5 full slots plus a 15 minute remainder.
    const morning = slots.filter((slot) => slot.endTime <= '12:00');
    expect(morning).toHaveLength(6);
    expect(morning.at(-1)).toEqual({ startTime: '11:45', endTime: '12:00' });
  });

  it('never runs a slot past closing time when the day does not divide evenly', () => {
    const slots = buildDaySlots(hours({ slotDurationMinutes: 45 }));

    for (const slot of slots) {
      expect(slot.endTime <= '17:00').toBe(true);
    }
  });

  it('supports a custom opening time', () => {
    const slots = buildDaySlots(
      hours({ openingTime: '08:15', closingTime: '09:15', lunchStart: null, lunchEnd: null }),
    );

    expect(slots).toEqual([
      { startTime: '08:15', endTime: '08:45' },
      { startTime: '08:45', endTime: '09:15' },
    ]);
  });

  it('treats a missing lunch window as one continuous session', () => {
    const slots = buildDaySlots(
      hours({ openingTime: '07:00', closingTime: '09:00', lunchStart: null, lunchEnd: null }),
    );

    expect(slots.map((slot) => slot.startTime)).toEqual([
      '07:00',
      '07:30',
      '08:00',
      '08:30',
    ]);
  });

  it('produces no slots when the clinic is shut', () => {
    expect(
      buildDaySlots(hours({ openingTime: '09:00', closingTime: '09:00' })),
    ).toEqual([]);
  });
});

describe('isValidClinicHours', () => {
  it('accepts the defaults and every allowed duration', () => {
    expect(isValidClinicHours(DEFAULT_CLINIC_HOURS)).toBe(true);
    for (const duration of [30, 45, 60]) {
      expect(isValidClinicHours(hours({ slotDurationMinutes: duration }))).toBe(true);
    }
  });

  it('rejects an unsupported duration', () => {
    expect(isValidClinicHours(hours({ slotDurationMinutes: 20 }))).toBe(false);
  });

  it('rejects closing at or before opening', () => {
    expect(isValidClinicHours(hours({ closingTime: '08:00' }))).toBe(false);
    expect(isValidClinicHours(hours({ openingTime: '18:00' }))).toBe(false);
  });

  it('rejects a lunch window outside opening hours or inverted', () => {
    expect(isValidClinicHours(hours({ lunchStart: '07:00' }))).toBe(false);
    expect(isValidClinicHours(hours({ lunchStart: '13:00', lunchEnd: '12:00' }))).toBe(false);
    expect(isValidClinicHours(hours({ lunchEnd: '18:00' }))).toBe(false);
  });

  it('rejects malformed times', () => {
    expect(isValidClinicHours(hours({ openingTime: '8:00' }))).toBe(false);
    expect(isValidClinicHours(hours({ closingTime: '25:00' }))).toBe(false);
  });

  it('rejects a day shorter than one slot', () => {
    expect(
      isValidClinicHours(
        hours({ openingTime: '08:00', closingTime: '08:20', lunchStart: null, lunchEnd: null }),
      ),
    ).toBe(false);
  });
});
