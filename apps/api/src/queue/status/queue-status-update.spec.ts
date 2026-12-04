import { QueueStatus } from '@prisma/client';
import {
  anyDate,
  anyString,
  createQueueTestContext,
  makeEntry,
  now,
  objectContaining,
} from '../test-utils/queue-mocks';
import { QueueService } from '../queue.service';

describe('QueueService – updateEntryStatus', () => {
  let service: QueueService;
  let tx: ReturnType<typeof createQueueTestContext>['tx'];
  let prisma: ReturnType<typeof createQueueTestContext>['prisma'];

  beforeEach(() => {
    ({ service, tx, prisma } = createQueueTestContext());
  });

  it('starts consultation before the grace deadline and clears the deadline', async () => {
    const called = makeEntry({
      status: QueueStatus.CALLED,
      graceExpiresAt: new Date(Date.now() + 60_000),
    });
    const inService = makeEntry({
      ...called,
      status: QueueStatus.IN_CONSULTATION,
      graceExpiresAt: null,
    });
    prisma.queueEntry.findFirst.mockResolvedValue(called);
    tx.queueEntry.findFirst.mockResolvedValue(called);
    tx.queueEntry.updateMany.mockResolvedValue({ count: 1 });
    tx.queueEntry.findUnique.mockResolvedValue(inService);
    prisma.queueEntry.count.mockResolvedValue(0);

    const result = await service.updateEntryStatus(1, 10, {
      status: QueueStatus.IN_CONSULTATION,
    });

    expect(tx.queueEntry.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 10, dailyQueueId: 1, status: QueueStatus.CALLED },
        data: objectContaining({
          status: QueueStatus.IN_CONSULTATION,
          consultationStartedAt: anyDate(),
          graceExpiresAt: null,
        }),
      }),
    );
    expect(result.status).toBe(QueueStatus.IN_CONSULTATION);
  });

  it('marks a called patient as no-show and saves noShowAt', async () => {
    const called = makeEntry({
      status: QueueStatus.CALLED,
      graceExpiresAt: new Date(Date.now() + 60_000),
    });
    const noShow = makeEntry({ ...called, status: QueueStatus.NO_SHOW, noShowAt: now });
    prisma.queueEntry.findFirst.mockResolvedValue(called);
    tx.queueEntry.findFirst.mockResolvedValue(called);
    tx.queueEntry.updateMany.mockResolvedValue({ count: 1 });
    tx.queueEntry.findUnique.mockResolvedValue(noShow);
    prisma.queueEntry.count.mockResolvedValue(0);

    const result = await service.updateEntryStatus(1, 10, {
      status: QueueStatus.NO_SHOW,
    });

    expect(result).toMatchObject({ status: QueueStatus.NO_SHOW, no_show_at: anyString() });
    expect(tx.queueEntry.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 10, dailyQueueId: 1, status: QueueStatus.CALLED },
        data: objectContaining({
          status: QueueStatus.NO_SHOW,
          noShowAt: anyDate(),
          graceExpiresAt: null,
        }),
      }),
    );
  });

  it('appends timestamped notes after stripping HTML instead of overwriting', async () => {
    const called = makeEntry({ status: QueueStatus.CALLED, notes: 'Earlier note' });
    const updated = makeEntry({
      ...called,
      status: QueueStatus.IN_CONSULTATION,
      notes: `Earlier note\n[${now.toISOString()}] Follow-up needed`,
    });
    prisma.queueEntry.findFirst.mockResolvedValue(called);
    tx.queueEntry.findFirst.mockResolvedValue(called);
    tx.queueEntry.updateMany.mockResolvedValue({ count: 1 });
    tx.queueEntry.findUnique.mockResolvedValue(updated);
    prisma.queueEntry.count.mockResolvedValue(0);

    const result = await service.updateEntryStatus(1, 10, {
      status: QueueStatus.IN_CONSULTATION,
      notes: '<b>Follow-up</b> <i>needed</i>',
    });

    const updateData = (
      tx.queueEntry.updateMany.mock.calls[0]?.[0] as
        | { data?: { notes: string } }
        | undefined
    )?.data as { notes: string };
    expect(updateData.notes).toMatch(
      /^Earlier note\n\[\d{4}-\d{2}-\d{2}T.*\] Follow-up needed$/,
    );
    expect(result.notes).toBe(updated.notes);
  });

  it('does not overwrite existing notes when submitted notes become empty after stripping', async () => {
    const called = makeEntry({ status: QueueStatus.CALLED, notes: 'Earlier note' });
    const updated = makeEntry({ ...called, status: QueueStatus.IN_CONSULTATION });
    prisma.queueEntry.findFirst.mockResolvedValue(called);
    tx.queueEntry.findFirst.mockResolvedValue(called);
    tx.queueEntry.updateMany.mockResolvedValue({ count: 1 });
    tx.queueEntry.findUnique.mockResolvedValue(updated);
    prisma.queueEntry.count.mockResolvedValue(0);

    await service.updateEntryStatus(1, 10, {
      status: QueueStatus.IN_CONSULTATION,
      notes: '<p> </p>',
    });

    const updateData = (
      tx.queueEntry.updateMany.mock.calls[0]?.[0] as
        | { data?: Record<string, unknown> }
        | undefined
    )?.data;
    expect(updateData).not.toHaveProperty('notes');
  });

  it('does not allow notes when transitioning to CALLED', async () => {
    prisma.queueEntry.findFirst.mockResolvedValue(makeEntry());

    await expect(
      service.updateEntryStatus(1, 10, { status: QueueStatus.CALLED, notes: '' }),
    ).rejects.toMatchObject({
      response: {
        code: 'VALIDATION_ERROR',
        message: 'Notes are not allowed when status is CALLED.',
      },
      status: 400,
    });
    expect(tx.queueEntry.updateMany).not.toHaveBeenCalled();
  });

  it('requires call-next to transition a waiting entry to CALLED', async () => {
    prisma.queueEntry.findFirst.mockResolvedValue(makeEntry());

    await expect(
      service.updateEntryStatus(1, 10, { status: QueueStatus.CALLED }),
    ).rejects.toMatchObject({
      response: {
        code: 'VALIDATION_ERROR',
        message: 'Use call-next to transition a waiting entry to CALLED.',
      },
      status: 400,
    });
    expect(tx.queueEntry.updateMany).not.toHaveBeenCalled();
  });

  it('cancels a waiting entry and records cancelledAt', async () => {
    const waiting = makeEntry();
    const cancelled = makeEntry({
      ...waiting,
      status: QueueStatus.CANCELLED,
      cancelledAt: now,
    });
    prisma.queueEntry.findFirst.mockResolvedValue(waiting);
    tx.queueEntry.findFirst.mockResolvedValue(waiting);
    tx.queueEntry.updateMany.mockResolvedValue({ count: 1 });
    tx.queueEntry.findUnique.mockResolvedValue(cancelled);
    prisma.queueEntry.count.mockResolvedValue(0);

    const result = await service.updateEntryStatus(1, 10, {
      status: QueueStatus.CANCELLED,
    });

    expect(tx.queueEntry.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: objectContaining({ status: QueueStatus.CANCELLED, cancelledAt: anyDate() }),
      }),
    );
    expect(result.cancelled_at).toBe(now.toISOString());
  });

  it('completes only the current in-consultation ticket', async () => {
    const current = makeEntry({ status: QueueStatus.IN_CONSULTATION });
    const done = makeEntry({ ...current, status: QueueStatus.COMPLETED });
    prisma.queueEntry.findFirst.mockResolvedValue(current);
    tx.queueEntry.findFirst.mockResolvedValue(current);
    tx.queueEntry.updateMany.mockResolvedValue({ count: 1 });
    tx.queueEntry.findUnique.mockResolvedValue(done);
    prisma.queueEntry.count.mockResolvedValue(0);

    const result = await service.updateEntryStatus(1, 10, {
      status: QueueStatus.COMPLETED,
    });

    const updateArgs = tx.queueEntry.updateMany.mock.calls[0]?.[0] as {
      where: { status: QueueStatus };
      data: { status: QueueStatus };
    };
    expect(updateArgs.where.status).toBe(QueueStatus.IN_CONSULTATION);
    expect(updateArgs.data.status).toBe(QueueStatus.COMPLETED);
    expect(result.status).toBe(QueueStatus.COMPLETED);
  });

  it('rejects starting consultation or completing an expired booking', async () => {
    const expiredCalled = makeEntry({
      status: QueueStatus.CALLED,
      appointmentId: 50,
    });
    const expiredConsulting = makeEntry({
      status: QueueStatus.IN_CONSULTATION,
      appointmentId: 50,
    });
    const expiredAppointment = {
      status: 'BOOKED',
      slot: {
        clinicDate: new Date('2020-01-01T00:00:00.000Z'),
        endTime: '09:30',
      },
    };
    tx.appointment.findUnique.mockResolvedValue(expiredAppointment);

    prisma.queueEntry.findFirst.mockResolvedValueOnce(expiredCalled);
    tx.queueEntry.findFirst.mockResolvedValueOnce(expiredCalled);
    await expect(
      service.updateEntryStatus(1, 10, { status: QueueStatus.IN_CONSULTATION }),
    ).rejects.toMatchObject({
      response: { code: 'BOOKING_EXPIRED' },
      status: 409,
    });

    prisma.queueEntry.findFirst.mockResolvedValueOnce(expiredConsulting);
    tx.queueEntry.findFirst.mockResolvedValueOnce(expiredConsulting);
    await expect(
      service.updateEntryStatus(1, 10, { status: QueueStatus.COMPLETED }),
    ).rejects.toMatchObject({
      response: { code: 'BOOKING_EXPIRED' },
      status: 409,
    });
    expect(tx.queueEntry.updateMany).not.toHaveBeenCalled();
    expect(tx.appointment.updateMany).not.toHaveBeenCalled();
  });

  it('still allows marking an expired called booking as NO_SHOW', async () => {
    const expiredCalled = makeEntry({
      status: QueueStatus.CALLED,
      appointmentId: 50,
    });
    const noShow = makeEntry({
      ...expiredCalled,
      status: QueueStatus.NO_SHOW,
      noShowAt: now,
    });
    tx.queueEntry.findFirst.mockResolvedValue(expiredCalled);
    tx.queueEntry.updateMany.mockResolvedValue({ count: 1 });
    tx.appointment.findUnique.mockResolvedValue({
      status: 'BOOKED',
      slot: {
        clinicDate: new Date('2020-01-01T00:00:00.000Z'),
        endTime: '09:30',
      },
    });
    tx.queueEntry.findUnique.mockResolvedValue(noShow);
    prisma.queueEntry.count.mockResolvedValue(0);

    const result = await service.updateEntryStatus(1, 10, {
      status: QueueStatus.NO_SHOW,
    });

    expect(result.status).toBe(QueueStatus.NO_SHOW);
    expect(tx.appointment.updateMany).toHaveBeenCalledWith({
      where: { id: 50, status: 'BOOKED' },
      data: { status: 'NO_SHOW' },
    });
  });

  it('returns the NO_SHOW entry cleanly when grace expiration runs at the start of the request', async () => {
    const expiredCalled = makeEntry({
      id: 10,
      ticketNumber: 'W-010',
      status: QueueStatus.CALLED,
      graceExpiresAt: new Date(Date.now() - 5_000),
    });
    const autoNoShow = makeEntry({
      ...expiredCalled,
      status: QueueStatus.NO_SHOW,
      graceExpiresAt: null,
      noShowAt: now,
    });
    prisma.queueEntry.findMany.mockResolvedValueOnce([expiredCalled]);
    tx.queueEntry.findFirst.mockResolvedValueOnce(expiredCalled);
    tx.queueEntry.updateMany.mockResolvedValueOnce({ count: 1 });
    tx.queueEntry.findUnique.mockResolvedValueOnce(autoNoShow);
    prisma.queueEntry.findFirst.mockResolvedValueOnce(autoNoShow);

    const result = await service.updateEntryStatus(1, 10, {
      status: QueueStatus.NO_SHOW,
    });

    expect(result.status).toBe(QueueStatus.NO_SHOW);
    expect(result.ticket_number).toBe('W-010');
  });
});
