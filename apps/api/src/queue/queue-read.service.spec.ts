import { QueueStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { QueueEventsService } from './queue-events.service';
import { QueueLifecycleService } from './queue-lifecycle.service';
import { QueueReadService } from './queue-read.service';

describe('QueueReadService patient response', () => {
  it('omits staff metrics, provider details, and private notes', async () => {
    const currentServing = {
      id: 8,
      ticketNumber: 'A-008',
      status: QueueStatus.CALLED,
      calledAt: new Date('2026-11-06T09:00:00.000Z'),
      graceExpiresAt: new Date('2026-11-06T09:03:00.000Z'),
      roomNumber: 'Counter 1',
      provider: 'Staff-only provider',
      firstName: 'Patient Name',
      lastName: null,
      reasonForVisit: 'Private reason',
      notes: 'Private consultation note',
    };
    const prisma = {
      dailyQueue: {
        findUnique: jest.fn().mockResolvedValue({
          id: 4,
          clinicDate: new Date('2026-11-06T00:00:00.000Z'),
          isOpen: true,
          fallbackServiceMinutes: 15,
        }),
      },
      queueEntry: {
        findMany: jest.fn().mockResolvedValue([]),
        findFirst: jest.fn().mockResolvedValue(currentServing),
        count: jest.fn(),
      },
    };
    const events = new QueueEventsService();
    const lifecycle = new QueueLifecycleService(
      prisma as unknown as PrismaService,
    );
    const service = new QueueReadService(
      prisma as unknown as PrismaService,
      events,
      lifecycle,
    );

    const response = await service.getQueueStatus(4);
    const serving = response.currently_serving;

    expect(serving).toMatchObject({
      ticket_number: 'A-008',
      status: QueueStatus.CALLED,
      room_number: 'Counter 1',
    });
    expect(serving).not.toHaveProperty('provider');
    expect(serving).not.toHaveProperty('grace_expires_at');
    expect(serving).not.toHaveProperty('patient_name');
    expect(serving).not.toHaveProperty('reason_for_visit');
    expect(serving).not.toHaveProperty('notes');
    expect(response).not.toHaveProperty('waiting_breakdown');
    expect(response).not.toHaveProperty('total_completed_today');
    expect(response).not.toHaveProperty('total_no_shows_today');
    expect(prisma.queueEntry.count).not.toHaveBeenCalled();
  });

  it('estimates queue position and wait from active tickets and completed durations', async () => {
    const completed = {
      consultationStartedAt: new Date('2026-11-06T09:00:00.000Z'),
      completedAt: new Date('2026-11-06T09:12:30.000Z'),
    };
    const waiting = {
      status: QueueStatus.WAITING,
      calledAt: null,
      consultationStartedAt: null,
    };
    const prisma = {
      queueEntry: {
        findUnique: jest.fn().mockResolvedValue({ queueNumber: 8 }),
        findMany: jest.fn((query: { where: { queueNumber?: unknown } }) =>
          Promise.resolve(
            query.where.queueNumber
              ? [waiting, waiting]
              : [completed, completed, completed],
          ),
        ),
      },
    };
    const service = new QueueReadService(
      prisma as unknown as PrismaService,
      new QueueEventsService(),
      new QueueLifecycleService(prisma as unknown as PrismaService),
    );

    await expect(
      service.getQueuePositionAndWait(4, { fallbackServiceMinutes: 15 }, 12),
    ).resolves.toEqual({
      position: 3,
      estimatedWaitMinutes: 26,
      isRunningLate: false,
    });
    expect(prisma.queueEntry.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          dailyQueueId: 4,
          status: {
            in: [
              QueueStatus.WAITING,
              QueueStatus.CALLED,
              QueueStatus.IN_CONSULTATION,
            ],
          },
          queueNumber: { lt: 8 },
        }),
      }),
    );
  });

  it('excludes expired same-day bookings from ordered waiting entries', async () => {
    const now = new Date();
    const todayDate = new Date(
      `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}T00:00:00.000Z`,
    );
    const prisma = {
      queueEntry: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 1,
            queueNumber: 1,
            source: 'ONLINE',
            ticketNumber: 'A-001',
            status: QueueStatus.WAITING,
            firstName: 'Past Slot',
            lastName: null,
            reasonForVisit: 'Checkup',
            appointment: {
              status: 'BOOKED',
              slotId: 10,
              slot: {
                clinicDate: new Date('2020-01-01T00:00:00.000Z'),
                endTime: '08:30',
                capacity: 1,
              },
            },
          },
          {
            id: 2,
            queueNumber: 2,
            source: 'ONLINE',
            ticketNumber: 'A-002',
            status: QueueStatus.WAITING,
            firstName: 'Future Slot',
            lastName: null,
            reasonForVisit: 'Checkup',
            appointment: {
              status: 'BOOKED',
              slotId: 11,
              slot: {
                clinicDate: todayDate,
                endTime: '23:59',
                capacity: 1,
              },
            },
          },
        ]),
      },
    };
    const service = new QueueReadService(
      prisma as unknown as PrismaService,
      new QueueEventsService(),
      new QueueLifecycleService(prisma as unknown as PrismaService),
    );

    const entries = await service.getOrderedWaitingEntries(4, todayDate);

    expect(entries.map((entry) => entry.ticketNumber)).toEqual(['A-002']);
  });

  it('hides currently_serving when the linked same-day booking has expired', async () => {
    const expiredServing = {
      id: 8,
      ticketNumber: 'A-008',
      status: QueueStatus.IN_CONSULTATION,
      calledAt: new Date('2020-01-01T08:00:00.000Z'),
      graceExpiresAt: null,
      roomNumber: 'Counter 1',
      provider: 'Nurse',
      firstName: 'Late Patient',
      lastName: null,
      reasonForVisit: 'Checkup',
      appointment: {
        status: 'BOOKED',
        slot: {
          clinicDate: new Date('2020-01-01T00:00:00.000Z'),
          endTime: '08:30',
        },
      },
    };
    const prisma = {
      dailyQueue: {
        findUnique: jest.fn().mockResolvedValue({
          id: 4,
          clinicDate: new Date('2020-01-01T00:00:00.000Z'),
          isOpen: true,
          fallbackServiceMinutes: 15,
        }),
      },
      queueEntry: {
        findMany: jest.fn().mockResolvedValue([]),
        findFirst: jest.fn().mockResolvedValue(expiredServing),
        count: jest.fn().mockResolvedValue(0),
      },
    };
    const service = new QueueReadService(
      prisma as unknown as PrismaService,
      new QueueEventsService(),
      new QueueLifecycleService(prisma as unknown as PrismaService),
    );

    const status = await service.getQueueStatus(4);

    expect(status.currently_serving).toBeNull();
  });

  it('expires overdue CALLED entries with missing graceExpiresAt or expired bookings', async () => {
    const now = new Date('2026-12-03T10:20:00.000Z');
    const calledLegacy = {
      id: 11,
      ticketNumber: 'W-001',
      status: QueueStatus.CALLED,
      calledAt: new Date('2026-12-03T10:00:00.000Z'),
      graceExpiresAt: null,
      appointmentId: null,
      notes: null,
      appointment: null,
    };
    const tx = {
      queueEntry: {
        findFirst: jest.fn().mockResolvedValue(calledLegacy),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUnique: jest.fn().mockResolvedValue({
          ...calledLegacy,
          status: QueueStatus.NO_SHOW,
          noShowAt: now,
        }),
      },
      queueStatusHistory: { create: jest.fn().mockResolvedValue({ id: 1 }) },
    };
    const prisma = {
      $transaction: jest.fn(async (cb: (client: typeof tx) => Promise<unknown>) =>
        cb(tx),
      ),
      queueEntry: {
        findMany: jest.fn().mockResolvedValue([calledLegacy]),
      },
    };
    const service = new QueueReadService(
      prisma as unknown as PrismaService,
      new QueueEventsService(),
      new QueueLifecycleService(prisma as unknown as PrismaService),
    );

    const expired = await service.expireCalledEntries(4, now);

    expect(expired).toEqual(['W-001']);
    expect(tx.queueEntry.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: QueueStatus.NO_SHOW }),
      }),
    );
  });

  it('sweeps overdue BOOKED appointments and WAITING queue entries to NO_SHOW', async () => {
    const now = new Date('2026-12-03T10:30:00.000Z');
    const tx = {
      appointment: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      queueEntry: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      queueStatusHistory: { create: jest.fn().mockResolvedValue({ id: 1 }) },
    };
    const prisma = {
      $transaction: jest.fn(async (cb: (client: typeof tx) => Promise<unknown>) =>
        cb(tx),
      ),
      queueEntry: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      appointment: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 77,
            slot: {
              clinicDate: new Date('2020-01-01T00:00:00.000Z'),
              endTime: '08:30',
            },
            queueEntries: [
              {
                id: 55,
                dailyQueueId: 4,
                ticketNumber: 'A-010',
                status: QueueStatus.WAITING,
                patientId: 12,
                phoneNumber: '+639171234567',
              },
            ],
          },
        ]),
      },
    };
    const events = new QueueEventsService();
    const emitSpy = jest.spyOn(events, 'emit');
    const service = new QueueReadService(
      prisma as unknown as PrismaService,
      events,
      new QueueLifecycleService(prisma as unknown as PrismaService),
    );

    const summary = await service.sweepOverdueEntries(now);

    expect(summary).toEqual({ expiredCalledCount: 0, expiredBookingCount: 1 });
    expect(tx.appointment.updateMany).toHaveBeenCalledWith({
      where: { id: 77, status: 'BOOKED' },
      data: { status: 'NO_SHOW' },
    });
    expect(tx.queueEntry.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 55,
          status: { in: [QueueStatus.WAITING, QueueStatus.CALLED] },
        },
        data: expect.objectContaining({ status: QueueStatus.NO_SHOW }),
      }),
    );
    expect(emitSpy).toHaveBeenCalledWith(
      4,
      'queue:updated',
      expect.objectContaining({ ticketNumber: 'A-010', status: QueueStatus.NO_SHOW }),
    );
  });
});
