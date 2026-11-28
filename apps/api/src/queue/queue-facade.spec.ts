import { describe, expect, it, jest } from '@jest/globals';
import { PrismaService } from '../prisma/prisma.service';
import { QueueEventsService } from './queue-events.service';
import { QueueLifecycleService } from './queue-lifecycle.service';
import { QueueReadService } from './queue-read.service';
import { QueueService } from './queue.service';

describe('QueueService (facade delegation)', () => {
  function buildService() {
    const prisma = {
      $transaction: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
      dailyQueue: { findUnique: jest.fn<(...args: unknown[]) => Promise<unknown>>() },
      queueEntry: {
        count: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
        findFirst: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
        findMany: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
        findUnique: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
        updateMany: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
      },
      queueStatusHistory: { create: jest.fn<(...args: unknown[]) => Promise<unknown>>() },
    };
    const events = new QueueEventsService();
    const lifecycle = new QueueLifecycleService(prisma as unknown as PrismaService);
    const queueRead = new QueueReadService(prisma as unknown as PrismaService, events, lifecycle);
    const service = new QueueService(prisma as unknown as PrismaService, events, queueRead, lifecycle);
    return { service, prisma };
  }

  it('is defined with all public methods', () => {
    const { service } = buildService();
    expect(service).toBeDefined();
    expect(typeof service.joinWalkIn).toBe('function');
    expect(typeof service.joinOnline).toBe('function');
    expect(typeof service.joinStaffGenerated).toBe('function');
    expect(typeof service.callNext).toBe('function');
    expect(typeof service.recallCurrent).toBe('function');
    expect(typeof service.updateEntryStatus).toBe('function');
    expect(typeof service.getQueueStatus).toBe('function');
    expect(typeof service.getStaffQueueStatus).toBe('function');
    expect(typeof service.getTrackingStatus).toBe('function');
    expect(typeof service.getMyQueueEntry).toBe('function');
    expect(typeof service.getTodayQueue).toBe('function');
  });
});
