import { ConflictException, NotFoundException } from '@nestjs/common';
import { getManilaCalendarDate } from '../../common/is-slot-past.util';
import { PrismaService } from '../../prisma/prisma.service';
import { QueueEventsService } from '../queue-events.service';

// Accepts check-ins again after today's queue was closed. Tickets cancelled and
// bookings moved to Needs Reschedule by the closing are left as they are.
export async function reopenQueueFlow(
  deps: { prisma: PrismaService; events: QueueEventsService },
  queueId: number,
  now: Date = new Date(),
) {
  const { prisma, events } = deps;
  const queue = await prisma.dailyQueue.findUnique({
    where: { id: queueId },
    select: { clinicDate: true },
  });
  if (!queue) {
    throw new NotFoundException({
      code: 'QUEUE_NOT_FOUND',
      message: 'The target queue session was not found.',
    });
  }
  if (queue.clinicDate.toISOString().slice(0, 10) !== getManilaCalendarDate(now)) {
    throw new ConflictException({
      code: 'QUEUE_NOT_TODAY',
      message: "Only today's queue can be reopened.",
    });
  }

  await prisma.dailyQueue.update({
    where: { id: queueId },
    data: { isOpen: true },
  });
  events.emit(queueId, 'queue:updated', {
    queueId,
    status: 'OPEN',
    timestamp: now.toISOString(),
  });

  return { message: 'The queue is open again.', is_open: true };
}
