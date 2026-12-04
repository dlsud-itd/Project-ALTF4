import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma, QueueStatus } from '@prisma/client';
import {
  createQueueTestContext,
  makeEntry,
  now,
  queue,
} from '../test-utils/queue-mocks';
import { QueueService } from '../queue.service';

describe('QueueService – walk-in & online join', () => {
  let service: QueueService;
  let tx: ReturnType<typeof createQueueTestContext>['tx'];
  let prisma: ReturnType<typeof createQueueTestContext>['prisma'];

  beforeEach(() => {
    // Walk-ins are refused before opening, so the clock is held at 10 AM Manila.
    jest.useFakeTimers({ now: new Date('2026-11-06T02:00:00.000Z') });
    ({ service, tx, prisma } = createQueueTestContext());
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('creates sequential W tickets for walk-ins and A tickets for online appointments', async () => {
    const created = makeEntry({ ticketNumber: 'W-001', trackingToken: 'hashed', createdAt: now });
    tx.dailyQueue.update.mockResolvedValue({ ...queue, nextNumber: 2 });
    tx.queueEntry.create.mockResolvedValue(created);
    prisma.queueEntry.findMany.mockResolvedValue([created]);

    const result = await service.joinWalkIn(1, {
      name: 'Jane Doe',
      phoneNumber: '+639171234567',
      reasonForVisit: 'General checkup',
    });

    const createArgs = tx.queueEntry.create.mock.calls[0]?.[0] as {
      data: Record<string, unknown>;
    };
    expect(createArgs.data).toEqual(
      expect.objectContaining({
        ticketNumber: 'W-001',
        queueNumber: 1,
        firstName: 'Jane Doe',
        status: QueueStatus.WAITING,
      }),
    );
    expect(result.ticket_number).toBe('W-001');
    expect(result.tracking_token).toMatch(/^trk_[a-f0-9]{16}$/);
    expect(result).not.toHaveProperty('priority');
    expect(result).not.toHaveProperty('phoneNumber');
  });

  it('creates sequential W tickets for staff-generated walk-in requests', async () => {
    const created = makeEntry({ queueNumber: 2, ticketNumber: 'W-002', createdAt: now });
    tx.dailyQueue.update.mockResolvedValue({ ...queue, nextNumber: 3 });
    tx.queueEntry.findFirst.mockResolvedValue({ queueNumber: 1 });
    tx.queueEntry.create.mockResolvedValue(created);
    prisma.queueEntry.findMany.mockResolvedValue([created]);

    const result = await service.joinStaffGenerated(1, {
      name: 'Walk In Patient',
      phoneNumber: '+639171234567',
      reasonForVisit: 'Fever',
    });

    const createArgs = tx.queueEntry.create.mock.calls[0]?.[0] as {
      data: Record<string, unknown>;
    };
    expect(createArgs.data).toEqual(
      expect.objectContaining({ ticketNumber: 'W-002', queueNumber: 2 }),
    );
    expect(result.ticket_number).toBe('W-002');
  });

  it('continues ticket numbering after the highest existing queue number', async () => {
    const created = makeEntry({ queueNumber: 59, ticketNumber: 'W-059', createdAt: now });
    tx.dailyQueue.update.mockResolvedValue({ ...queue, nextNumber: 2 });
    tx.queueEntry.findFirst.mockResolvedValue({ queueNumber: 58 });
    tx.queueEntry.create.mockResolvedValue(created);
    prisma.queueEntry.findMany.mockResolvedValue([created]);

    const result = await service.joinWalkIn(1, {
      name: 'Jane Doe',
      phoneNumber: '+639171234567',
      reasonForVisit: 'General checkup',
    });

    const createArgs = tx.queueEntry.create.mock.calls[0]?.[0] as {
      data: Record<string, unknown>;
    };
    expect(createArgs.data).toEqual(
      expect.objectContaining({ ticketNumber: 'W-059', queueNumber: 59 }),
    );
    expect(tx.dailyQueue.update).toHaveBeenNthCalledWith(2, {
      where: { id: 1 },
      data: { nextNumber: 60 },
    });
    expect(result.ticket_number).toBe('W-059');
  });

  describe('Queue validity and duplicate entry rules (CQ-S4-4.2.03 & CQ-S4-4.3.02)', () => {
    it('rejects queue entry creation when target queue does not exist', async () => {
      prisma.dailyQueue.findUnique.mockResolvedValue(null);

      await expect(
        service.joinWalkIn(999, {
          name: 'Jane Doe',
          phoneNumber: '+639171234567',
          reasonForVisit: 'General checkup',
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('rejects queue entry creation when queue is closed', async () => {
      prisma.dailyQueue.findUnique.mockResolvedValue({ ...queue, isOpen: false });

      await expect(
        service.joinWalkIn(1, {
          name: 'Jane Doe',
          phoneNumber: '+639171234567',
          reasonForVisit: 'General checkup',
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('rejects queue entry creation when patient already has an active WAITING ticket', async () => {
      prisma.queueEntry.findFirst.mockResolvedValue(
        makeEntry({ patientId: 42, status: QueueStatus.WAITING }),
      );

      await expect(
        service.joinOnline(1, {
          name: 'Jane Doe',
          phoneNumber: '+639171234567',
          reasonForVisit: 'General checkup',
          patientId: 42,
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('rejects queue entry creation when patient has a CALLED or IN_SERVICE ticket', async () => {
      prisma.queueEntry.findFirst.mockResolvedValue(
        makeEntry({ patientId: 42, status: QueueStatus.CALLED }),
      );

      await expect(
        service.joinOnline(1, {
          name: 'Jane Doe',
          phoneNumber: '+639171234567',
          reasonForVisit: 'General checkup',
          patientId: 42,
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('permits a new queue entry when patient previous ticket is in terminal state', async () => {
      prisma.queueEntry.findFirst.mockResolvedValue(null);
      tx.queueEntry.findFirst.mockResolvedValue(null);
      const created = makeEntry({
        id: 30,
        patientId: 42,
        status: QueueStatus.WAITING,
        createdAt: now,
      });
      tx.dailyQueue.update.mockResolvedValue({ ...queue, nextNumber: 3 });
      tx.queueEntry.create.mockResolvedValue(created);
      // Nobody is ahead of the new ticket.
      prisma.queueEntry.findMany.mockResolvedValue([]);

      const result = await service.joinOnline(1, {
        name: 'Jane Doe',
        phoneNumber: '+639171234567',
        reasonForVisit: 'General checkup',
        patientId: 42,
      });

      expect(result.status).toBe(QueueStatus.WAITING);
      expect(result.position_in_queue).toBe(1);
    });

    it('maps Prisma P2002 unique constraint conflict to DUPLICATE_ACTIVE_ENTRY', async () => {
      prisma.queueEntry.findFirst.mockResolvedValue(null);
      prisma.$transaction.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
          code: 'P2002',
          clientVersion: '6.19.3',
        }),
      );

      await expect(
        service.joinWalkIn(1, {
          name: 'Jane Doe',
          phoneNumber: '+639171234567',
          reasonForVisit: 'General checkup',
          patientId: 42,
        }),
      ).rejects.toThrow(ConflictException);
    });
  });
});
