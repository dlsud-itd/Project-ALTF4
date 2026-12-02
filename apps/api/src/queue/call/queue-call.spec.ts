import { QueueStatus } from '@prisma/client';
import {
  anyDate,
  createQueueTestContext,
  makeEntry,
  now,
  objectContaining,
} from '../test-utils/queue-mocks';
import { QueueService } from '../queue.service';

describe('QueueService – callNext & recallCurrent', () => {
  let service: QueueService;
  let tx: ReturnType<typeof createQueueTestContext>['tx'];
  let prisma: ReturnType<typeof createQueueTestContext>['prisma'];

  beforeEach(() => {
    ({ service, tx, prisma } = createQueueTestContext());
  });

  it('calls the oldest eligible waiting ticket in deterministic order', async () => {
    const eventPayloads: unknown[] = [];
    const subscription = service
      .getQueueEvents(1)
      .subscribe((event) => eventPayloads.push(event.data));
    const waiting = makeEntry({ id: 20, queueNumber: 2, ticketNumber: 'A-002' });
    const called = makeEntry({
      ...waiting,
      status: QueueStatus.CALLED,
      calledAt: now,
      graceExpiresAt: new Date(now.getTime() + 180_000),
    });
    prisma.queueEntry.findMany.mockResolvedValue([waiting]);
    tx.queueEntry.findFirst.mockResolvedValue(null);
    tx.queueEntry.updateMany.mockResolvedValue({ count: 1 });
    tx.queueEntry.findUnique.mockResolvedValue(called);

    const result = await service.callNext(1, {
      room: 'Counter 1',
      provider: 'Dr. Ana Santos',
    });

    expect(prisma.queueEntry.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { dailyQueueId: 1, status: QueueStatus.WAITING },
        orderBy: [{ createdAt: 'asc' }, { queueNumber: 'asc' }, { id: 'asc' }],
        select: expect.objectContaining({ id: true }),
      }),
    );
    expect(result.ticket_number).toBe('A-002');
    expect(result.status).toBe(QueueStatus.CALLED);
    expect(result.grace_period_ms).toBe(180_000);
    expect(new Date(result.grace_expires_at).getTime()).toBe(
      new Date(result.called_at).getTime() + result.grace_period_ms,
    );
    expect(result).toMatchObject({
      room_number: 'Counter 1',
      provider: 'Dr. Ana Santos',
    });
    expect(tx.queueEntry.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: objectContaining({
          status: QueueStatus.CALLED,
          roomNumber: 'Counter 1',
          provider: 'Dr. Ana Santos',
          calledAt: anyDate(),
          graceExpiresAt: anyDate(),
        }),
      }),
    );
    expect(tx.queueStatusHistory.create).toHaveBeenCalledWith({
      data: { queueEntryId: called.id, status: QueueStatus.CALLED },
    });
    expect(JSON.stringify(eventPayloads)).not.toContain('Ada Lovelace');
    subscription.unsubscribe();
  });

  it('records a linked appointment queue entry as CALLED without completing the appointment', async () => {
    const waiting = makeEntry({ appointmentId: 55, status: QueueStatus.WAITING });
    const called = makeEntry({ ...waiting, status: QueueStatus.CALLED, calledAt: now });
    prisma.queueEntry.findMany.mockResolvedValue([waiting]);
    tx.queueEntry.findFirst.mockResolvedValue(null);
    tx.queueEntry.updateMany.mockResolvedValue({ count: 1 });
    tx.queueEntry.findUnique.mockResolvedValue(called);

    await service.callNext(1, { room: 'Counter 1', provider: 'Clinic staff' });

    expect(tx.queueEntry.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: objectContaining({ status: QueueStatus.CALLED, calledAt: anyDate() }),
      }),
    );
    expect(tx.appointment.updateMany).not.toHaveBeenCalled();
  });

  it('skips expired bookings and calls the next eligible waiting entry', async () => {
    const expiredBooking = makeEntry({
      id: 19,
      queueNumber: 1,
      ticketNumber: 'A-001',
      appointmentId: 50,
      appointment: {
        status: 'BOOKED',
        slot: {
          clinicDate: new Date('2020-01-01T00:00:00.000Z'),
          endTime: '09:30',
        },
      },
    });
    const walkIn = makeEntry({ id: 20, queueNumber: 2, ticketNumber: 'A-002' });
    const calledWalkIn = makeEntry({
      ...walkIn,
      status: QueueStatus.CALLED,
      calledAt: now,
      graceExpiresAt: new Date(now.getTime() + 180_000),
    });
    prisma.queueEntry.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([expiredBooking, walkIn]);
    tx.queueEntry.findFirst.mockResolvedValue(null);
    tx.queueEntry.updateMany.mockResolvedValue({ count: 1 });
    tx.queueEntry.findUnique.mockResolvedValue(calledWalkIn);

    const result = await service.callNext(1, {
      room: 'Counter 1',
      provider: 'Dr. Ana Santos',
    });

    expect(result.ticket_number).toBe('A-002');
    expect(tx.queueEntry.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: objectContaining({ id: 20 }),
      }),
    );
  });

  it('returns 409 QUEUE_EMPTY when only expired bookings are waiting', async () => {
    const expiredBooking = makeEntry({
      id: 19,
      appointmentId: 50,
      appointment: {
        status: 'BOOKED',
        slot: {
          clinicDate: new Date('2020-01-01T00:00:00.000Z'),
          endTime: '09:30',
        },
      },
    });
    prisma.queueEntry.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([expiredBooking]);
    prisma.queueEntry.findFirst.mockResolvedValueOnce(null);

    await expect(
      service.callNext(1, { room: 'Counter 1', provider: 'Dr. Ana Santos' }),
    ).rejects.toMatchObject({
      response: { code: 'QUEUE_EMPTY', message: 'No patients are waiting.' },
      status: 409,
    });
    expect(tx.queueEntry.updateMany).not.toHaveBeenCalled();
  });

  it('returns 409 QUEUE_EMPTY without claiming an entry', async () => {
    prisma.queueEntry.findMany.mockResolvedValue([]);
    prisma.queueEntry.findFirst.mockResolvedValueOnce(null);

    await expect(
      service.callNext(1, { room: 'Counter 1', provider: 'Dr. Ana Santos' }),
    ).rejects.toMatchObject({
      response: { code: 'QUEUE_EMPTY', message: 'No patients are waiting.' },
      status: 409,
    });
    expect(tx.queueEntry.updateMany).not.toHaveBeenCalled();
  });

  it('returns 409 STATION_BUSY when a patient is already active', async () => {
    const waiting = makeEntry();
    prisma.queueEntry.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([waiting]);
    tx.queueEntry.updateMany.mockResolvedValue({ count: 1 });
    tx.queueEntry.findFirst.mockResolvedValue(
      makeEntry({ status: QueueStatus.IN_CONSULTATION }),
    );

    await expect(
      service.callNext(1, { room: 'Counter 1', provider: 'Dr. Ana Santos' }),
    ).rejects.toMatchObject({
      response: { code: 'STATION_BUSY' },
      status: 409,
    });
    expect(tx.queueStatusHistory.create).not.toHaveBeenCalled();
  });

  it('returns 409 ALREADY_CALLED when the conditional claim loses a race', async () => {
    prisma.queueEntry.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([makeEntry()]);
    tx.queueEntry.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      service.callNext(1, { room: 'Counter 1', provider: 'Dr. Ana Santos' }),
    ).rejects.toMatchObject({
      response: { code: 'ALREADY_CALLED' },
      status: 409,
    });
    expect(tx.queueStatusHistory.create).not.toHaveBeenCalled();
  });

  it('lets only one of two concurrent call-next requests claim the same ticket', async () => {
    const waiting = makeEntry();
    const called = makeEntry({ ...waiting, status: QueueStatus.CALLED });
    let hasClaimed = false;
    prisma.queueEntry.findMany.mockImplementation((...args: unknown[]) => {
      const query = args[0] as { where?: { status?: QueueStatus } } | undefined;
      return Promise.resolve(
        query?.where?.status === QueueStatus.WAITING ? [waiting] : [],
      );
    });
    tx.queueEntry.findFirst.mockResolvedValue(null);
    tx.queueEntry.findUnique.mockResolvedValue(called);
    tx.queueEntry.updateMany.mockImplementation(() => {
      if (hasClaimed) return Promise.resolve({ count: 0 });
      hasClaimed = true;
      return Promise.resolve({ count: 1 });
    });

    const request = () =>
      service.callNext(1, { room: 'Counter 1', provider: 'Dr. Ana Santos' });
    const outcomes = await Promise.all([
      request().then((value) => ({ value }), (error: unknown) => ({ error })),
      request().then((value) => ({ value }), (error: unknown) => ({ error })),
    ]);

    expect(outcomes.filter((outcome) => 'value' in outcome)).toHaveLength(1);
    const conflict = outcomes.find((outcome) => 'error' in outcome);
    expect(conflict).toMatchObject({
      error: { response: { code: 'ALREADY_CALLED' }, status: 409 },
    });
    expect(tx.queueStatusHistory.create).toHaveBeenCalledTimes(1);
  });

  it('rejects invalid call-next room and provider values with named fields', async () => {
    await expect(
      service.callNext(1, { room: '   ', provider: 'P'.repeat(61) }),
    ).rejects.toMatchObject({
      response: { code: 'VALIDATION_ERROR', message: 'Invalid fields: room, provider.' },
      status: 400,
    });
    expect(prisma.queueEntry.findFirst).not.toHaveBeenCalled();
    expect(tx.queueEntry.updateMany).not.toHaveBeenCalled();
  });

  it('rejects recalling a called entry whose linked booking has expired', async () => {
    const expiredCalled = makeEntry({
      status: QueueStatus.CALLED,
      calledAt: now,
      appointmentId: 50,
      appointment: {
        status: 'BOOKED',
        slot: {
          clinicDate: new Date('2020-01-01T00:00:00.000Z'),
          endTime: '09:30',
        },
      },
    });
    prisma.queueEntry.findFirst.mockResolvedValue(expiredCalled);
    prisma.queueEntry.findMany.mockResolvedValue([]);

    await expect(service.recallCurrent(1)).rejects.toMatchObject({
      response: { code: 'BOOKING_EXPIRED' },
      status: 409,
    });
  });

  it('recalls the current called patient without changing calledAt', async () => {
    const eventPayloads: unknown[] = [];
    const subscription = service
      .getQueueEvents(1)
      .subscribe((event) => eventPayloads.push(event.data));
    const currentEntry = makeEntry({
      status: QueueStatus.CALLED,
      calledAt: now,
      roomNumber: 'Counter 2',
    });
    prisma.queueEntry.findFirst.mockResolvedValue(currentEntry);
    prisma.queueEntry.findMany.mockResolvedValue([]);

    const result = await service.recallCurrent(1);

    expect(result).toEqual({
      queue_entry_id: currentEntry.id,
      ticket_number: currentEntry.ticketNumber,
      status: QueueStatus.CALLED,
    });
    expect(JSON.stringify(eventPayloads)).toContain('"recalled":true');
    expect(prisma.queueEntry.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { dailyQueueId: 1, status: QueueStatus.CALLED },
      }),
    );
    expect(prisma.queueEntry.updateMany).not.toHaveBeenCalled();
    subscription.unsubscribe();
  });
});
