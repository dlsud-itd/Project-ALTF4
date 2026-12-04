import { QueueStatus } from '@prisma/client';
import {
  anyDate,
  createQueueTestContext,
  makeEntry,
  now,
  objectContaining,
} from '../test-utils/queue-mocks';
import { QueueService } from '../queue.service';

describe('QueueService – lifecycle transitions & grace expiration', () => {
  let service: QueueService;
  let tx: ReturnType<typeof createQueueTestContext>['tx'];
  let prisma: ReturnType<typeof createQueueTestContext>['prisma'];

  beforeEach(() => {
    ({ service, tx, prisma } = createQueueTestContext());
  });

  it('marks an expired CALLED ticket NO_SHOW only once', async () => {
    const expired = makeEntry({
      status: QueueStatus.CALLED,
      graceExpiresAt: new Date(now.getTime() - 1),
    });
    prisma.queueEntry.findMany.mockImplementation((...args: unknown[]) => {
      const query = args[0] as { where: { status: QueueStatus } };
      return Promise.resolve(
        query.where.status === QueueStatus.CALLED
          ? [{ id: expired.id, ticketNumber: expired.ticketNumber }]
          : [],
      );
    });
    tx.queueEntry.findFirst.mockResolvedValue(expired);
    tx.queueEntry.findUnique.mockResolvedValue(expired);
    tx.queueEntry.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });
    prisma.queueEntry.findFirst.mockResolvedValue(null);
    prisma.queueEntry.count.mockResolvedValue(0);

    await service.getQueueStatus(1);
    await service.getQueueStatus(1);

    expect(tx.queueEntry.updateMany).toHaveBeenCalledTimes(2);
    expect(tx.queueStatusHistory.create).toHaveBeenCalledTimes(1);
    expect(tx.queueStatusHistory.create).toHaveBeenCalledWith({
      data: { queueEntryId: expired.id, status: QueueStatus.NO_SHOW },
    });
    expect(tx.queueEntry.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: objectContaining({ status: QueueStatus.NO_SHOW, noShowAt: anyDate() }),
      }),
    );
  });

  it('runs the complete WAITING to CALLED to IN_CONSULTATION to COMPLETED path', async () => {
    const waiting = makeEntry();
    const called = makeEntry({ ...waiting, status: QueueStatus.CALLED });
    const consulting = makeEntry({
      ...waiting,
      status: QueueStatus.IN_CONSULTATION,
      consultationStartedAt: now,
    });
    const completed = makeEntry({
      ...waiting,
      status: QueueStatus.COMPLETED,
      completedAt: now,
    });
    prisma.queueEntry.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([waiting])
      .mockResolvedValue([]);
    prisma.queueEntry.findFirst
      .mockResolvedValueOnce(called)
      .mockResolvedValueOnce(consulting);
    tx.queueEntry.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(called)
      .mockResolvedValueOnce(consulting);
    tx.queueEntry.updateMany.mockResolvedValue({ count: 1 });
    tx.queueEntry.findUnique
      .mockResolvedValueOnce(called)
      .mockResolvedValueOnce(consulting)
      .mockResolvedValueOnce(completed);
    prisma.queueEntry.count.mockResolvedValue(0);

    const callResult = await service.callNext(1, {
      room: 'Room 4',
      provider: 'Dr. Ana Santos',
    });
    const arrivalResult = await service.updateEntryStatus(1, 10, {
      status: QueueStatus.IN_CONSULTATION,
    });
    const completionResult = await service.updateEntryStatus(1, 10, {
      status: QueueStatus.COMPLETED,
    });

    expect([
      callResult.status,
      arrivalResult.status,
      completionResult.status,
    ]).toEqual([
      QueueStatus.CALLED,
      QueueStatus.IN_CONSULTATION,
      QueueStatus.COMPLETED,
    ]);
    expect(tx.queueStatusHistory.create).toHaveBeenCalledTimes(3);
  });

  it('rejects starting consultation for a ticket that is not called', async () => {
    tx.queueEntry.findFirst.mockResolvedValue(makeEntry());
    await expect(
      service.updateEntryStatus(1, 10, { status: QueueStatus.IN_CONSULTATION }),
    ).rejects.toMatchObject({
      response: {
        code: 'INVALID_TRANSITION',
        currentStatus: QueueStatus.WAITING,
        requestedStatus: QueueStatus.IN_CONSULTATION,
        allowedNextStatuses: [QueueStatus.CALLED, QueueStatus.CANCELLED],
      },
      status: 409,
    });
    expect(tx.queueEntry.updateMany).not.toHaveBeenCalled();
    expect(prisma.queueStatusHistory.create).not.toHaveBeenCalled();
  });

  it('rejects any transition out of a terminal status with current and allowed statuses', async () => {
    tx.queueEntry.findFirst.mockResolvedValue(
      makeEntry({ status: QueueStatus.COMPLETED }),
    );

    await expect(
      service.updateEntryStatus(1, 10, { status: QueueStatus.CANCELLED }),
    ).rejects.toMatchObject({
      response: {
        code: 'INVALID_TRANSITION',
        currentStatus: QueueStatus.COMPLETED,
        requestedStatus: QueueStatus.CANCELLED,
        allowedNextStatuses: [],
      },
      status: 409,
    });
    expect(tx.queueEntry.updateMany).not.toHaveBeenCalled();
  });
});
