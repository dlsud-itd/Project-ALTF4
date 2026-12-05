import { Prisma, QueueStatus } from '@prisma/client';
import { getManilaDateTime } from './is-slot-past.util';

type OwnSlot = { clinicDate: Date; startTime: string } | null | undefined;

// Which earlier tickets really are ahead: a waiting booked patient counts only
// once their slot has started, or when it starts no later than one's own.
export function entriesAheadFilter(
  ownSlot: OwnSlot,
  now: Date = new Date(),
): Prisma.QueueEntryWhereInput {
  const [today, clock] = getManilaDateTime(now).split('T');
  const time = clock.slice(0, 5);
  let latestStart = ownSlot?.startTime ?? time;
  if (
    ownSlot?.clinicDate?.toISOString().slice(0, 10) === today &&
    time > latestStart
  ) {
    latestStart = time;
  }
  return {
    OR: [
      { appointmentId: null },
      { status: { not: QueueStatus.WAITING } },
      { appointment: { slot: { startTime: { lte: latestStart } } } },
    ],
  };
}

// Everything ahead of one ticket in the line. The line follows the joining time,
// which staff can swap to reorder it; ticket numbers never change.
export function ticketsAheadFilter(
  own: { queueNumber: number; createdAt?: Date; slot?: OwnSlot },
  now: Date = new Date(),
): Prisma.QueueEntryWhereInput {
  return {
    OR: [
      { status: { in: [QueueStatus.CALLED, QueueStatus.IN_CONSULTATION] } },
      {
        AND: [
          {
            OR: [
              { createdAt: { lt: own.createdAt } },
              { createdAt: own.createdAt, queueNumber: { lt: own.queueNumber } },
            ],
          },
          entriesAheadFilter(own.slot, now),
        ],
      },
    ],
  };
}
