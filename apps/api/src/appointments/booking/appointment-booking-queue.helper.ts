import { Prisma, QueueSource, QueueStatus } from '@prisma/client';
import {
  ACTIVE_QUEUE_STATUSES,
  DEFAULT_SERVICE_DURATION_MINUTES,
} from '../../common/clinic.constants';
import {
  estimateQueueWaitMinutes,
  getAverageServiceDurationMinutes,
} from '../../common/queue-wait.util';
import { formatBookingId, formatTicketNumber } from '../../common/ticket-number.util';
import { entriesAheadFilter } from '../../common/queue-ahead.util';

export async function createQueueEntryForAppointmentTx(
  tx: Prisma.TransactionClient,
  params: {
    patientId: number;
    appointmentId: number;
    clinicDate: Date;
    reasonForVisit?: string;
  },
) {
  const { patientId, appointmentId, clinicDate, reasonForVisit } = params;
  const patientRecord = await tx.user.findUnique({
    where: { id: patientId },
    select: { fullName: true, phoneNumber: true },
  });
  const slotDateOnly = new Date(
    `${clinicDate.toISOString().slice(0, 10)}T00:00:00.000Z`,
  );
  let dailyQueue = await tx.dailyQueue.findUnique({
    where: { clinicDate: slotDateOnly },
  });
  if (!dailyQueue) {
    dailyQueue = await tx.dailyQueue.create({
      data: {
        clinicDate: slotDateOnly,
        isOpen: true,
        nextNumber: 1,
        fallbackServiceMinutes: DEFAULT_SERVICE_DURATION_MINUTES,
      },
    });
  }
  const allocatedQueue = await tx.dailyQueue.update({
    where: { id: dailyQueue.id },
    data: { nextNumber: { increment: 1 } },
  });
  const nextNumber = allocatedQueue.nextNumber - 1;
  const ticketNumber = formatTicketNumber(nextNumber, QueueSource.ONLINE);
  const createdQueueEntry = await tx.queueEntry.create({
    data: {
      dailyQueueId: dailyQueue.id,
      patientId,
      appointmentId,
      queueNumber: nextNumber,
      ticketNumber,
      source: QueueSource.ONLINE,
      status: QueueStatus.WAITING,
      firstName: patientRecord?.fullName ?? 'Patient',
      phoneNumber: patientRecord?.phoneNumber ?? null,
      reasonForVisit: reasonForVisit ?? 'Scheduled Consultation',
    },
  });
  await tx.appointment.update({
    where: { id: appointmentId },
    data: { bookingId: formatBookingId(ticketNumber, slotDateOnly) },
  });
  await tx.queueStatusHistory.create({
    data: {
      queueEntryId: createdQueueEntry.id,
      status: QueueStatus.WAITING,
    },
  });
  const booked = await tx.appointment.findUnique({
    where: { id: appointmentId },
    select: { slot: { select: { clinicDate: true, startTime: true } } },
  });
  const ticketsAhead = await tx.queueEntry.count({
    where: {
      dailyQueueId: dailyQueue.id,
      status: { in: [...ACTIVE_QUEUE_STATUSES] },
      queueNumber: { lt: nextNumber },
      ...entriesAheadFilter(booked?.slot),
    },
  });
  const completedTickets = await tx.queueEntry.findMany({
    where: {
      dailyQueueId: dailyQueue.id,
      status: QueueStatus.COMPLETED,
    },
    select: {
      consultationStartedAt: true,
      completedAt: true,
    },
  });
  const fallbackMinutes =
    dailyQueue.fallbackServiceMinutes ?? DEFAULT_SERVICE_DURATION_MINUTES;
  const waitMinutes = estimateQueueWaitMinutes(
    ticketsAhead,
    getAverageServiceDurationMinutes(completedTickets, fallbackMinutes) ??
      fallbackMinutes,
  );
  return {
    queueId: dailyQueue.id,
    queueEntry: createdQueueEntry,
    reservedQueueEntry: {
      id: createdQueueEntry.id,
      ticketNumber,
      queueNumber: nextNumber,
      status: QueueStatus.WAITING,
      positionInQueue: ticketsAhead + 1,
      estimatedWaitMinutes: waitMinutes,
    },
  };
}
