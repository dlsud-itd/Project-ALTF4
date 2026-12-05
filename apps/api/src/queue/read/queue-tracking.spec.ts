import { NotFoundException } from '@nestjs/common';
import { QueueStatus } from '@prisma/client';
import {
  completedVisits,
  createQueueTestContext,
  makeEntry,
  now,
  queue,
} from '../test-utils/queue-mocks';
import { QueueService } from '../queue.service';

describe('QueueService – Tracking & Patient Entry (CQ-S4-4.3.03)', () => {
  let service: QueueService;
  let prisma: ReturnType<typeof createQueueTestContext>['prisma'];

  beforeEach(() => {
    ({ service, prisma } = createQueueTestContext());
  });

  it('returns only public ticket status fields from token tracking', async () => {
    const entry = makeEntry({
      status: QueueStatus.WAITING,
      trackingToken: 'hashed',
    });
    prisma.queueEntry.findFirst
      .mockResolvedValueOnce({ dailyQueueId: 1 })
      .mockResolvedValueOnce(entry);
    prisma.queueEntry.findMany.mockResolvedValue([]);
    prisma.dailyQueue.findUnique.mockResolvedValue(queue);

    const result = await service.getTrackingStatus('trk_0123456789abcdef');

    expect(result).toEqual({
      queue_id: 1,
      ticket_number: 'A-001',
      status: QueueStatus.WAITING,
      position_in_queue: 1,
      estimated_wait_minutes: 0,
      is_running_late: false,
    });
    expect(result).not.toHaveProperty('firstName');
    expect(result).not.toHaveProperty('lastName');
    expect(result).not.toHaveProperty('phoneNumber');
    expect(result).not.toHaveProperty('reasonForVisit');
  });

  it('estimates with the default service time before three visits are completed', async () => {
    const entry = makeEntry({ status: QueueStatus.WAITING, trackingToken: 'hashed' });
    prisma.queueEntry.findFirst
      .mockResolvedValueOnce({ dailyQueueId: 1 })
      .mockResolvedValueOnce(entry);
    // One patient waiting ahead; no completed consultations yet.
    prisma.queueEntry.findMany.mockImplementation(({ where }: any) =>
      Promise.resolve(
        where.queueNumber
          ? [{ status: QueueStatus.WAITING, calledAt: null, consultationStartedAt: null }]
          : [],
      ),
    );
    prisma.queueEntry.findUnique.mockResolvedValue(entry);
    prisma.dailyQueue.findUnique.mockResolvedValue(queue);

    const result = await service.getTrackingStatus('trk_0123456789abcdef');

    expect(result.estimated_wait_minutes).toBe(queue.fallbackServiceMinutes);
  });

  it('includes only the remaining grace time when a tracked ticket is CALLED', async () => {
    const entry = makeEntry({
      status: QueueStatus.CALLED,
      graceExpiresAt: new Date(Date.now() + 60_000),
      trackingToken: 'hashed',
    });
    prisma.queueEntry.findFirst
      .mockResolvedValueOnce({ dailyQueueId: 1 })
      .mockResolvedValueOnce(entry);
    prisma.queueEntry.findMany.mockResolvedValue([]);
    prisma.dailyQueue.findUnique.mockResolvedValue(queue);

    const result = await service.getTrackingStatus('trk_0123456789abcdef');

    expect(result).toHaveProperty('time_remaining_seconds');
    expect(Object.keys(result).sort()).toEqual([
      'estimated_wait_minutes',
      'is_running_late',
      'position_in_queue',
      'queue_id',
      'status',
      'ticket_number',
      'time_remaining_seconds',
    ]);
  });

  it('throws NotFoundException when tracking token does not exist', async () => {
    prisma.queueEntry.findFirst.mockResolvedValue(null);

    await expect(service.getTrackingStatus('trk_unknown')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('returns the active queue entry for an authenticated patient with position and wait estimate', async () => {
    const myEntry = makeEntry({
      id: 15,
      patientId: 88,
      ticketNumber: 'A-002',
      queueNumber: 2,
      status: QueueStatus.WAITING,
      roomNumber: 'Room 101',
    });
    const firstEntry = makeEntry({
      id: 10,
      patientId: 99,
      queueNumber: 1,
      status: QueueStatus.WAITING,
    });

    prisma.queueEntry.findFirst.mockResolvedValue(myEntry);
    prisma.queueEntry.findUnique.mockResolvedValue({
      queueNumber: myEntry.queueNumber,
    });
    prisma.queueEntry.count.mockResolvedValue(1);
    prisma.queueEntry.findMany.mockImplementation((...args: unknown[]) => {
      const query = args[0] as {
        where: { status: unknown; queueNumber?: unknown };
      };
      if (query.where.queueNumber) {
        return Promise.resolve([firstEntry]);
      }
      if (query.where.status === QueueStatus.COMPLETED) {
        return Promise.resolve(completedVisits(15));
      }
      return Promise.resolve([]);
    });

    const res = await service.getMyQueueEntry(1, 88);

    expect(res).toEqual({
      queue_entry_id: 15,
      queue_id: 1,
      ticket_number: 'A-002',
      position_in_queue: 2,
      estimated_wait_minutes: 15,
      is_running_late: false,
      status: QueueStatus.WAITING,
      room_number: 'Room 101',
      joined_at: now.toISOString(),
      called_at: null,
      grace_expires_at: null,
    });
  });

  it('returns null when authenticated patient has no active queue entry', async () => {
    prisma.queueEntry.findFirst.mockResolvedValue(null);

    const res = await service.getMyQueueEntry(1, 88);

    expect(res).toBeNull();
  });

  it('rejects getMyQueueEntry when the queue session does not exist', async () => {
    prisma.dailyQueue.findUnique.mockResolvedValue(null);

    await expect(service.getMyQueueEntry(999, 88)).rejects.toThrow(
      NotFoundException,
    );
  });
});
