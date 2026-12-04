import { QueueStatus } from '@prisma/client';
import * as clinicHours from '../common/clinic-hours';
import { createQueueTestContext, makeEntry, now } from './test-utils/queue-mocks';

// "now" in the mocks is 8:00 AM Manila on 2026-11-06.
describe('Walk-ins and appointment timing', () => {
  const dto = { room: 'Counter 1', provider: 'Dr. Ana Santos' };
  const booked = (startTime: string) =>
    makeEntry({
      id: 19,
      appointmentId: 50,
      appointment: {
        status: 'BOOKED',
        slot: { clinicDate: new Date('2099-01-05T00:00:00.000Z'), startTime, endTime: '15:00' },
      },
    });

  it('does not call a booked patient before their slot starts', async () => {
    const { service, prisma, tx } = createQueueTestContext();
    prisma.queueEntry.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([booked('14:30')]);
    prisma.queueEntry.findFirst.mockResolvedValueOnce(null);

    await expect(service.callNext(1, dto)).rejects.toMatchObject({
      response: {
        code: 'APPOINTMENT_NOT_DUE',
        message: 'No patient can be called yet. The next appointment starts at 2:30 PM.',
      },
    });
    expect(tx.queueEntry.updateMany).not.toHaveBeenCalled();
  });

  it('opens and closes walk-ins at the administrator\'s hours', async () => {
    jest.restoreAllMocks();
    const hours = {
      slotDurationMinutes: 30,
      openingTime: '07:00',
      closingTime: '16:00',
      lunchStart: null,
      lunchEnd: null,
    };
    const prisma = { systemSetting: { findUnique: async () => hours } };
    const at = (time: string) =>
      clinicHours.findWalkInClosedReason(prisma as never, new Date(`2026-11-06T${time}:00+08:00`));

    expect(await at('06:59')).toMatchObject({ code: 'CLINIC_NOT_OPEN_YET' });
    expect(await at('07:00')).toBeNull();
    expect(await at('15:59')).toBeNull();
    expect((await at('16:00'))?.message).toContain('4:00 PM');
  });

  it('cancels walk-ins left waiting', async () => {
    const { queueRead, prisma, tx } = createQueueTestContext();
    prisma.queueEntry.findMany.mockResolvedValue([{ id: 3, dailyQueueId: 1, ticketNumber: 'W-003' }]);
    tx.queueEntry.updateMany.mockResolvedValue({ count: 1 });

    expect(await queueRead.cancelEndedWalkIns(now)).toBe(1);
    expect(tx.queueEntry.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { status: QueueStatus.CANCELLED, cancelledAt: now },
      }),
    );
  });
});
