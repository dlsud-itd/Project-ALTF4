import { QueueSource } from '@prisma/client';

/** Formats queue ticket IDs as A-XXX for appointments and W-XXX for walk-ins. */
export function formatTicketNumber(
  queueNumber: number,
  source: QueueSource,
): string {
  const prefix = source === QueueSource.ONLINE ? 'A' : 'W';
  return `${prefix}-${String(queueNumber).padStart(3, '0')}`;
}

/** Formats booking IDs as the ticket plus its queue date, e.g. A002-120326. */
export function formatBookingId(ticketNumber: string, queueDate: Date): string {
  const [year, month, day] = queueDate.toISOString().slice(0, 10).split('-');
  return `${ticketNumber.replace('-', '')}-${month}${day}${year.slice(-2)}`;
}
