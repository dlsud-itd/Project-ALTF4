import { QueueSource } from '@prisma/client';

/** Formats queue ticket IDs as A-XXX for appointments and W-XXX for walk-ins. */
export function formatTicketNumber(
  queueNumber: number,
  source: QueueSource,
): string {
  const prefix = source === QueueSource.ONLINE ? 'A' : 'W';
  return `${prefix}-${String(queueNumber).padStart(3, '0')}`;
}
