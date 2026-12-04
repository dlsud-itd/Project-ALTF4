import { getClinicClosedReason } from './clinic-hours';

// Builds an instant from a Manila date and time.
const manila = (date: string, time: string): Date =>
  new Date(`${date}T${time}:00+08:00`);

describe('getClinicClosedReason', () => {
  const FRIDAY = '2026-11-27';
  const SATURDAY = '2026-11-28';
  const HOLIDAY = '2026-11-30';
  const morningSlot = [{ startTime: '08:00', endTime: '08:30' }];

  it('is open during weekday clinic hours', () => {
    expect(getClinicClosedReason([], manila(FRIDAY, '08:00'))).toBeNull();
    expect(getClinicClosedReason([], manila(FRIDAY, '16:59'))).toBeNull();
  });

  it('is closed before opening and from 5 PM', () => {
    expect(getClinicClosedReason([], manila(FRIDAY, '07:59'))).toContain(
      'outside clinic hours',
    );
    expect(getClinicClosedReason([], manila(FRIDAY, '17:00'))).toContain(
      'outside clinic hours',
    );
  });

  it('is closed at lunch even with a booked slot', () => {
    const lunchSlot = [{ startTime: '12:00', endTime: '12:30' }];
    expect(getClinicClosedReason(lunchSlot, manila(FRIDAY, '12:15'))).toContain(
      'lunch',
    );
  });

  it('is closed on weekends and holidays without bookings', () => {
    expect(getClinicClosedReason([], manila(SATURDAY, '09:00'))).toBe(
      'The clinic is closed today.',
    );
    expect(getClinicClosedReason([], manila(HOLIDAY, '09:00'))).toBe(
      'The clinic is closed today.',
    );
  });

  it('opens a weekend that has a booked slot, within clinic hours', () => {
    expect(
      getClinicClosedReason(morningSlot, manila(SATURDAY, '09:00')),
    ).toBeNull();
    expect(
      getClinicClosedReason(morningSlot, manila(SATURDAY, '20:00')),
    ).toContain('outside clinic hours');
  });

  it('stays open during a booked slot outside the usual hours', () => {
    const eveningSlot = [{ startTime: '18:00', endTime: '19:00' }];
    expect(
      getClinicClosedReason(eveningSlot, manila(FRIDAY, '18:30')),
    ).toBeNull();
  });
});

describe('getClinicClosedReason with the administrator\'s hours', () => {
  const hours = {
    slotDurationMinutes: 30,
    openingTime: '07:00',
    closingTime: '19:00',
    lunchStart: '11:00',
    lunchEnd: '11:30',
  };
  const at = (time: string) =>
    getClinicClosedReason([], manila('2026-11-27', time), hours);

  it('follows the saved opening, lunch and closing times', () => {
    expect(at('07:00')).toBeNull();
    expect(at('12:30')).toBeNull();
    expect(at('18:59')).toBeNull();
    expect(at('11:15')).toBe(
      'The clinic is closed for lunch (11:00 AM to 11:30 AM).',
    );
    expect(at('19:00')).toBe(
      'It is outside clinic hours (7:00 AM to 11:00 AM and 11:30 AM to 7:00 PM).',
    );
  });
});
