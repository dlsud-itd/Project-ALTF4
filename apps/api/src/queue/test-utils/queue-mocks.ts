import { jest } from '@jest/globals';
import { QueueSource, QueueStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import * as clinicHours from '../../common/clinic-hours';
import { QueueEventsService } from '../queue-events.service';
import { QueueLifecycleService } from '../queue-lifecycle.service';
import { QueueReadService } from '../queue-read.service';
import { QueueService } from '../queue.service';

export const now = new Date('2026-11-06T00:00:00.000Z');
export const anyDate = (): unknown => expect.any(Date);
export const anyString = (): unknown => expect.any(String);
export const objectContaining = (sample: Record<string, unknown>): unknown =>
  expect.objectContaining(sample);

export const queue = {
  id: 1,
  clinicDate: new Date('2026-11-06T00:00:00.000Z'),
  nextNumber: 1,
  isOpen: true,
  fallbackServiceMinutes: 15,
};

export function makeEntry(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id: 10,
    dailyQueueId: 1,
    patientId: null,
    appointmentId: null,
    queueNumber: 1,
    ticketNumber: 'A-001',
    source: QueueSource.WALK_IN,
    status: QueueStatus.WAITING,
    priority: 'NORMAL',
    trackingToken: null,
    firstName: 'Ada Lovelace',
    lastName: null,
    phoneNumber: 'private phone',
    reasonForVisit: 'private reason',
    roomNumber: null,
    notes: null,
    createdAt: now,
    calledAt: null,
    graceExpiresAt: null,
    updatedAt: now,
    ...overrides,
  };
}

// Wait times are only estimated once a day has enough completed visits.
export const completedVisits = (minutes: number) =>
  Array.from({ length: 3 }, () => ({
    consultationStartedAt: now,
    completedAt: new Date(now.getTime() + minutes * 60_000),
  }));

export function createQueueTestContext() {
  const tx = {
    $queryRaw: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    dailyQueue: {
      findUnique: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
      update: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    },
    queueEntry: {
      create: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
      findFirst: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
      findMany: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
      findUnique: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
      updateMany: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    },
    queueStatusHistory: {
      create: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    },
    appointment: {
      findUnique: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
      updateMany: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    },
  };
  const prisma = {
    $transaction: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    dailyQueue: {
      findUnique: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    },
    queueEntry: {
      count: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
      findFirst: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
      findMany: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
      findUnique: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
      updateMany: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    },
    queueStatusHistory: {
      create: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    },
  };

  jest.spyOn(clinicHours, 'findClinicClosedReason').mockResolvedValue(null);
  jest.spyOn(clinicHours, 'findWalkInClosedReason').mockResolvedValue(null);
  prisma.$transaction.mockImplementation(async (...args: unknown[]) => {
    const callback = args[0] as (client: typeof tx) => Promise<unknown>;
    return callback(tx);
  });
  prisma.dailyQueue.findUnique.mockResolvedValue(queue);
  tx.queueStatusHistory.create.mockResolvedValue({ id: 1 });
  tx.appointment.findUnique.mockResolvedValue(null);
  tx.appointment.updateMany.mockResolvedValue({ count: 1 });
  tx.dailyQueue.findUnique.mockResolvedValue(queue);
  prisma.queueStatusHistory.create.mockResolvedValue({ id: 1 });
  prisma.queueEntry.findMany.mockResolvedValue([]);
  prisma.queueEntry.findUnique.mockResolvedValue({ queueNumber: 1 });
  prisma.queueEntry.count.mockResolvedValue(0);

  const events = new QueueEventsService();
  const lifecycle = new QueueLifecycleService(prisma as unknown as PrismaService);
  const queueRead = new QueueReadService(
    prisma as unknown as PrismaService,
    events,
    lifecycle,
  );
  const service = new QueueService(
    prisma as unknown as PrismaService,
    events,
    queueRead,
    lifecycle,
  );

  return { tx, prisma, events, lifecycle, queueRead, service };
}
