import { AppointmentStatus } from '@prisma/client';
import { assertNoOtherBookingOnDayTx } from './appointment.helpers';

describe('one ticket per clinic day', () => {
  const clinicDate = new Date('2099-12-05T00:00:00.000Z');
  const booked = {
    status: AppointmentStatus.BOOKED,
    slot: { clinicDate, endTime: '11:00' },
  };
  const txWith = (appointments: unknown[], tickets = 0): any => ({
    appointment: { findMany: jest.fn().mockResolvedValue(appointments) },
    queueEntry: { count: jest.fn().mockResolvedValue(tickets) },
  });

  it('allows a day with no other booking', async () => {
    await expect(
      assertNoOtherBookingOnDayTx(txWith([]), 3, clinicDate, 7),
    ).resolves.toBeUndefined();
  });

  it('rejects a day that already has a booking', async () => {
    await expect(
      assertNoOtherBookingOnDayTx(txWith([booked]), 3, clinicDate),
    ).rejects.toThrow('You already have an appointment on this day');
  });

  it('rejects a day that already has an active ticket', async () => {
    await expect(
      assertNoOtherBookingOnDayTx(txWith([], 1), 3, clinicDate),
    ).rejects.toThrow('You already have an appointment on this day');
  });
});
