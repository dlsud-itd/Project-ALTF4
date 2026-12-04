import { QueueSource, QueueStatus } from '@prisma/client';
import {
  completedVisits,
  createQueueTestContext,
  makeEntry,
  now,
} from '../test-utils/queue-mocks';
import { QueueService } from '../queue.service';

describe('QueueService – Queue metrics and status retrieval (CQ-S4-4.3.01)', () => {
  let service: QueueService;
  let prisma: ReturnType<typeof createQueueTestContext>['prisma'];

  beforeEach(() => {
    ({ service, prisma } = createQueueTestContext());
  });

  it('returns accurate queue metrics including breakdown and average wait time', async () => {
    const e1 = makeEntry({ id: 1, source: QueueSource.WALK_IN, queueNumber: 1 });
    const e2 = makeEntry({ id: 2, source: QueueSource.ONLINE, queueNumber: 2 });
    const e3 = makeEntry({ id: 3, source: QueueSource.STAFF_GENERATED, queueNumber: 3 });

    prisma.queueEntry.findMany.mockImplementation((...args: unknown[]) => {
      const query = args[0] as { where: { status: QueueStatus } };
      if (query.where.status === QueueStatus.WAITING) {
        return Promise.resolve([e1, e2, e3]);
      }
      if (query.where.status === QueueStatus.COMPLETED) {
        return Promise.resolve(completedVisits(15));
      }
      return Promise.resolve([]);
    });
    prisma.queueEntry.findFirst.mockResolvedValue(null);
    prisma.queueEntry.count.mockResolvedValue(5);

    const status = (await service.getStaffQueueStatus(1)) as {
      total_waiting: number;
      waiting_breakdown: Record<string, number>;
      total_completed_today: number;
      avg_wait_time_minutes: number;
      is_active: boolean;
      last_updated: string;
      waiting_tickets: unknown[];
    };

    expect(status.total_waiting).toBe(3);
    expect(status.waiting_breakdown).toEqual({
      ONLINE: 1,
      WALK_IN: 1,
      STAFF_GENERATED: 1,
    });
    expect(status.total_completed_today).toBe(5);
    expect(status.avg_wait_time_minutes).toBe(15);
    expect(status.is_active).toBe(true);
    expect(status.last_updated).toBeDefined();
    expect(status.waiting_tickets[0]).toHaveProperty('patient_name');
    expect(status.waiting_tickets[0]).toHaveProperty('reason_for_visit');
    expect(prisma.queueEntry.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { dailyQueueId: 1, status: QueueStatus.WAITING },
        orderBy: [{ createdAt: 'asc' }, { queueNumber: 'asc' }, { id: 'asc' }],
      }),
    );
  });

  it('includes patient names and visit reasons in staff queue status only', async () => {
    const waiting = makeEntry({ id: 20, ticketNumber: 'A-020' });
    const inService = makeEntry({
      id: 21,
      ticketNumber: 'A-021',
      status: QueueStatus.IN_CONSULTATION,
      calledAt: now,
    });
    prisma.queueEntry.findMany.mockImplementation((...args: unknown[]) => {
      const query = args[0] as { where: { status: QueueStatus } };
      return Promise.resolve(
        query.where.status === QueueStatus.WAITING ? [waiting] : [],
      );
    });
    prisma.queueEntry.findFirst.mockResolvedValue(inService);
    prisma.queueEntry.count.mockResolvedValue(0);

    const status = (await service.getStaffQueueStatus(1)) as {
      currently_serving: Record<string, unknown> | null;
      waiting_tickets: unknown[];
    };

    expect(status.currently_serving).toMatchObject({
      patient_name: 'Ada Lovelace',
      reason_for_visit: 'private reason',
    });
    expect(status.waiting_tickets[0]).toMatchObject({
      patient_name: 'Ada Lovelace',
      reason_for_visit: 'private reason',
    });
  });

  it('returns no wait time and null current serving for an empty queue', async () => {
    prisma.queueEntry.findMany.mockResolvedValue([]);
    prisma.queueEntry.findFirst.mockResolvedValue(null);
    prisma.queueEntry.count.mockResolvedValue(0);

    const status = await service.getQueueStatus(1);

    expect(status.total_waiting).toBe(0);
    expect(status.currently_serving).toBeNull();
    expect(status.avg_wait_time_minutes).toBeNull();
  });

  it('reports the called ticket and its persisted grace deadline as current', async () => {
    prisma.queueEntry.findMany.mockResolvedValue([]);
    const called = makeEntry({
      status: QueueStatus.CALLED,
      calledAt: now,
      graceExpiresAt: new Date(now.getTime() + 180_000),
    });
    prisma.queueEntry.findFirst.mockResolvedValue(called);

    const status = (await service.getStaffQueueStatus(1)) as {
      currently_serving: Record<string, unknown> | null;
      grace_period_ms: number;
    };

    expect(status.currently_serving).toMatchObject({
      ticket_number: called.ticketNumber,
      status: QueueStatus.CALLED,
      called_at: now.toISOString(),
      grace_expires_at: new Date(now.getTime() + 180_000).toISOString(),
    });
    expect(status.grace_period_ms).toBe(180_000);
    expect(prisma.queueEntry.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          dailyQueueId: 1,
          status: { in: [QueueStatus.CALLED, QueueStatus.IN_CONSULTATION] },
        },
      }),
    );
  });

  it('reports the ticket currently in service', async () => {
    prisma.queueEntry.findMany.mockResolvedValue([]);
    const inService = makeEntry({
      id: 6,
      ticketNumber: 'A-006',
      status: QueueStatus.IN_CONSULTATION,
      updatedAt: now,
    });
    prisma.queueEntry.findFirst.mockResolvedValue(inService);

    const status = await service.getQueueStatus(1);

    expect(status.currently_serving?.ticket_number).toBe('A-006');
    expect(status.currently_serving?.status).toBe(QueueStatus.IN_CONSULTATION);
  });
});
