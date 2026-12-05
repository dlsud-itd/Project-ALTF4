import { ConflictException, NotFoundException } from '@nestjs/common';
import { QueueStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { QueueEventsService } from '../queue-events.service';
import { MoveDirection } from '../dto/move-entry.dto';

const NOT_WAITING = {
  code: 'ENTRY_NOT_WAITING',
  message: 'The queue just changed. Refresh and try again.',
};

// Moves a waiting ticket one place up or down by trading joining times with its
// neighbour. Ticket numbers and booked times are not changed.
export async function moveEntryFlow(
  deps: {
    prisma: PrismaService;
    events: QueueEventsService;
    getOrderedWaitingEntries: (
      queueId: number,
    ) => Promise<{ id: number; ticketNumber: string }[]>;
  },
  queueId: number,
  entryId: number,
  direction: MoveDirection,
  actorId: number,
) {
  const { prisma, events, getOrderedWaitingEntries } = deps;
  const line = await getOrderedWaitingEntries(queueId);
  const index = line.findIndex((entry) => entry.id === entryId);
  if (index < 0) {
    throw new NotFoundException({
      code: 'ENTRY_NOT_FOUND',
      message: 'That patient is no longer waiting.',
    });
  }
  const up = direction === MoveDirection.UP;
  const other = line[up ? index - 1 : index + 1];
  if (!other) {
    throw new ConflictException({
      code: 'CANNOT_MOVE',
      message: `This patient is already ${up ? 'first' : 'last'} in line.`,
    });
  }
  const moving = line[index];

  await prisma.$transaction(async (tx) => {
    const rows = await tx.queueEntry.findMany({
      where: {
        id: { in: [moving.id, other.id] },
        dailyQueueId: queueId,
        status: QueueStatus.WAITING,
      },
      select: { id: true, createdAt: true },
    });
    const own = rows.find((row) => row.id === moving.id)?.createdAt;
    const theirs = rows.find((row) => row.id === other.id)?.createdAt;
    if (!own || !theirs) {
      throw new ConflictException(NOT_WAITING);
    }
    // Identical times cannot be traded, so step just past the neighbour.
    const same = own.getTime() === theirs.getTime();
    const target = same ? new Date(theirs.getTime() + (up ? -1 : 1)) : theirs;
    await tx.queueEntry.update({
      where: { id: moving.id },
      data: { createdAt: target },
    });
    await tx.queueEntry.update({
      where: { id: other.id },
      data: { createdAt: own },
    });
  });

  const message = `${moving.ticketNumber} moved ${up ? 'up' : 'down'}.`;
  try {
    await prisma.auditLog.create({
      data: {
        actorId,
        action: 'QUEUE_REORDERED',
        entityTable: 'queue_entry',
        entityId: moving.id,
        description: `${message} Swapped places with ${other.ticketNumber}.`,
      },
    });
  } catch {
    // Audit log non-blocking
  }

  events.emit(queueId, 'queue:updated', {
    queueId,
    queueEntryId: moving.id,
    ticketNumber: moving.ticketNumber,
    status: QueueStatus.WAITING,
    timestamp: new Date().toISOString(),
  });

  return { message };
}
