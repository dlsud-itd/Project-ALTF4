import { entriesAheadFilter } from './queue-ahead.util';

const now = new Date('2026-11-06T10:00:00+08:00');
const today = new Date('2026-11-06T00:00:00.000Z');
const latestStart = (filter: ReturnType<typeof entriesAheadFilter>) =>
  (filter.OR?.[2] as { appointment: { slot: { startTime: { lte: string } } } })
    .appointment.slot.startTime.lte;

describe('entriesAheadFilter', () => {
  it('counts only bookings already due for a walk-in', () => {
    expect(latestStart(entriesAheadFilter(null, now))).toBe('10:00');
  });

  it('also counts earlier bookings for a later booked patient', () => {
    const slot = { clinicDate: today, startTime: '15:00' };
    expect(latestStart(entriesAheadFilter(slot, now))).toBe('15:00');
  });

  it('counts every due booking for a patient whose slot has started', () => {
    const slot = { clinicDate: today, startTime: '09:00' };
    expect(latestStart(entriesAheadFilter(slot, now))).toBe('10:00');
  });

  it('ignores the current time for a later day', () => {
    const slot = {
      clinicDate: new Date('2026-11-09T00:00:00.000Z'),
      startTime: '08:00',
    };
    expect(latestStart(entriesAheadFilter(slot, now))).toBe('08:00');
  });
});
