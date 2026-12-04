import { NotFoundException } from '@nestjs/common';
import { QueueStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { ACTIVE_QUEUE_STATUSES } from '../../common/clinic.constants';
import { toLocalDateStr } from './queue-position.helper';

type ReadTrackingDeps = {
  prisma: PrismaService;
  hashTrackingToken: (rawToken: string) => string;
  getQueueOrThrow: (
    queueId: number,
  ) => Promise<{ id: number; fallbackServiceMinutes: number }>;
  expireCalledEntries: (queueId: number) => Promise<string[]>;
  getQueuePositionAndWait: (
    queueId: number,
    queue: { fallbackServiceMinutes: number },
    entryId: number,
  ) => Promise<{
    position: number;
    estimatedWaitMinutes: number | null;
    isRunningLate: boolean;
  }>;
};

export async function getTrackingStatusFlow(
  deps: ReadTrackingDeps,
  trackingToken: string,
) {
  const {
    prisma,
    hashTrackingToken,
    getQueueOrThrow,
    expireCalledEntries,
    getQueuePositionAndWait,
  } = deps;
  const hashedToken = hashTrackingToken(trackingToken);
  const tokenEntry = await prisma.queueEntry.findFirst({
    where: { trackingToken: hashedToken },
    select: { dailyQueueId: true },
  });
  if (tokenEntry) {
    await expireCalledEntries(tokenEntry.dailyQueueId);
  }

  const entry = await prisma.queueEntry.findFirst({
    where: { trackingToken: hashedToken },
    select: {
      id: true,
      dailyQueueId: true,
      ticketNumber: true,
      status: true,
      graceExpiresAt: true,
    },
  });
  if (!entry) {
    throw new NotFoundException({
      code: 'TRACKING_TOKEN_NOT_FOUND',
      message: 'No active queue entry matches the tracking token.',
    });
  }

  const queue = await getQueueOrThrow(entry.dailyQueueId);
  const { position, estimatedWaitMinutes, isRunningLate } =
    await getQueuePositionAndWait(entry.dailyQueueId, queue, entry.id);

  return {
    queue_id: entry.dailyQueueId,
    ticket_number: entry.ticketNumber,
    status: entry.status,
    position_in_queue: position,
    estimated_wait_minutes: estimatedWaitMinutes,
    is_running_late: isRunningLate,
    ...(entry.status === QueueStatus.CALLED && entry.graceExpiresAt
      ? {
          time_remaining_seconds: Math.max(
            0,
            Math.ceil((entry.graceExpiresAt.getTime() - Date.now()) / 1000),
          ),
        }
      : {}),
  };
}

export async function getMyQueueEntryFlow(
  deps: ReadTrackingDeps,
  queueId: number,
  patientId: number,
) {
  const {
    prisma,
    getQueueOrThrow,
    expireCalledEntries,
    getQueuePositionAndWait,
  } = deps;
  const defaultQueue = await getQueueOrThrow(queueId);
  await expireCalledEntries(queueId);

  const todayDate = new Date(`${toLocalDateStr(new Date())}T00:00:00.000Z`);
  const selectFields = {
    id: true,
    dailyQueueId: true,
    ticketNumber: true,
    status: true,
    roomNumber: true,
    createdAt: true,
    calledAt: true,
    graceExpiresAt: true,
  };

  let entry = await prisma.queueEntry.findFirst({
    where: {
      dailyQueueId: queueId,
      patientId,
      status: { in: [...ACTIVE_QUEUE_STATUSES] },
      dailyQueue: { clinicDate: { gte: todayDate } },
    },
    select: selectFields,
    orderBy: { id: 'desc' },
  });

  if (!entry) {
    entry = await prisma.queueEntry.findFirst({
      where: {
        patientId,
        status: { in: [...ACTIVE_QUEUE_STATUSES] },
        dailyQueue: { clinicDate: { gte: todayDate } },
      },
      select: selectFields,
      orderBy: { id: 'desc' },
    });
  }

  if (!entry) return null;

  const targetQueueId = entry.dailyQueueId;
  const queue =
    targetQueueId === queueId
      ? defaultQueue
      : await getQueueOrThrow(targetQueueId);
  const { position, estimatedWaitMinutes, isRunningLate } =
    await getQueuePositionAndWait(targetQueueId, queue, entry.id);

  return {
    queue_entry_id: entry.id,
    queue_id: entry.dailyQueueId,
    ticket_number: entry.ticketNumber,
    position_in_queue: position,
    estimated_wait_minutes: estimatedWaitMinutes,
    is_running_late: isRunningLate,
    status: entry.status,
    room_number: entry.roomNumber,
    joined_at: entry.createdAt.toISOString(),
    called_at: entry.calledAt ? entry.calledAt.toISOString() : null,
    grace_expires_at: entry.graceExpiresAt
      ? entry.graceExpiresAt.toISOString()
      : null,
  };
}
