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
