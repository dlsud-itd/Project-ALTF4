import { AppointmentStatus, QueueStatus } from '@prisma/client';
import {
  carryOverAppointmentFlow,
  handleOverdueUnservedAppointmentsFlow,
} from './missed-appointments.helper';

describe('uncalled bookings', () => {
  // 08:31 in Manila, one minute after the 08:00-08:30 slot ended.
  const now = new Date('2026-11-06T00:31:00.000Z');
  const clinicDate = new Date('2026-11-06T00:00:00.000Z');
  const slot = { id: 1, clinicDate, startTime: '08:00', endTime: '08:30' };
  const appointment = {
    id: 7,
    patientId: 3,
    status: AppointmentStatus.BOOKED,
    slotId: 1,
    delayNotifiedAt: null,
    slot,
    queueEntries: [
      { id: 9, dailyQueueId: 1, ticketNumber: 'A-004', status: QueueStatus.WAITING },
    ],
  };

  it('moves to the next free slot as soon as the slot ends', async () => {
    const prisma: any = {
      appointment: {
        findMany: jest.fn().mockResolvedValue([appointment]),
        findUnique: jest.fn().mockResolvedValue(appointment),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      clinicSlot: {
        findMany: jest.fn().mockResolvedValue([
          { id: 2, clinicDate, startTime: '08:30', endTime: '09:00', capacity: 1, appointments: [] },
        ]),
      },
    };
    const notifications: any = { createForRecipients: jest.fn().mockResolvedValue(undefined) };

    await handleOverdueUnservedAppointmentsFlow(
      { prisma, events: { emit: jest.fn() } as any, notifications },
      now,
    );

    expect(prisma.appointment.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ slotId: 2 }) }),
    );
    expect(notifications.createForRecipients).toHaveBeenCalled();
  });

  it('does not move on top of another visit the patient has that day', async () => {
    const later = { id: 2, clinicDate, startTime: '09:00', endTime: '09:30' };
    const prisma: any = {
      appointment: {
        findUnique: jest.fn().mockResolvedValue(appointment),
        findMany: jest.fn().mockResolvedValue([{ slot: later }]),
        updateMany: jest.fn(),
      },
      clinicSlot: { findMany: jest.fn() },
    };

    const result = await carryOverAppointmentFlow(
      { prisma, events: { emit: jest.fn() } as any },
      appointment.id,
      now,
    );

    expect(result).toEqual({ carriedOver: false });
    expect(prisma.appointment.updateMany).not.toHaveBeenCalled();
  });
});
