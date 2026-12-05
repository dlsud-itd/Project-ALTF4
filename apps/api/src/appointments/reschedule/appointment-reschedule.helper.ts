import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import {
  AppointmentStatus,
  NotificationType,
  Prisma,
  QueueSource,
  QueueStatus,
} from '@prisma/client';
import { DEFAULT_SERVICE_DURATION_MINUTES } from '../../common/clinic.constants';
import { formatBookingId, formatTicketNumber } from '../../common/ticket-number.util';
import { NotificationsService } from '../../notifications/notifications.service';
import { PrismaService } from '../../prisma/prisma.service';
import { RescheduleAppointmentDto } from '../dto/reschedule-appointment.dto';
import {
  APPOINTMENT_ERROR_CODES,
  DuplicateBookingError,
  SlotUnavailableError,
} from '../shared/appointment.errors';
import {
  assertNoOtherBookingOnDayTx,
  lockAndValidateSlotTx,
  notifyBookingEvent,
} from '../shared/appointment.helpers';

const RESCHEDULED_PREFIX = 'Rescheduled Consultation';

// Keeps the reason the patient originally gave, so staff still see why the
// visit was booked instead of a generic reschedule label.
const buildRescheduledReason = (previousReason?: string | null): string => {
  const trimmed = previousReason?.trim();
  if (!trimmed) {
    return RESCHEDULED_PREFIX;
  }
  return `${RESCHEDULED_PREFIX}:(${trimmed})`;
};

export async function rescheduleAppointmentFlow(
  deps: {
    prisma: PrismaService;
    notifications?: NotificationsService;
  },
  patientId: number,
  appointmentId: number,
  dto: RescheduleAppointmentDto,
) {
  const { prisma, notifications } = deps;
  const appointment = await prisma.appointment.findUnique({
    where: { id: appointmentId },
    include: { slot: true },
  });

  if (!appointment) {
    throw new NotFoundException('Appointment not found');
  }
  if (appointment.patientId !== patientId) {
    throw new ForbiddenException(
      'You are not authorized to reschedule this appointment',
    );
  }
  const isNeedsReschedule =
    appointment.status === AppointmentStatus.NEEDS_RESCHEDULE;
  if (
    appointment.status !== AppointmentStatus.BOOKED &&
    !isNeedsReschedule
  ) {
    throw new BadRequestException(
      'Only active or reschedule-eligible appointments can be rescheduled',
    );
  }
  if (
    isNeedsReschedule &&
    appointment.rescheduleDeadline &&
    appointment.rescheduleDeadline <= new Date()
  ) {
    throw new BadRequestException(
      'The 7-day reschedule window for this booking has expired',
    );
  }
  if (dto.slotId === appointment.slotId) {
    throw new BadRequestException(
      'Appointment is already booked into this slot',
    );
  }

  let slot;
  try {
    slot = await prisma.$transaction(async (tx) => {
      // Lock the target slot row so concurrent bookings/reschedules serialize on capacity.
      const lockedSlot = await lockAndValidateSlotTx(tx, dto.slotId, patientId, true);

      const duplicateTime = await tx.appointment.findFirst({
        where: {
          id: { not: appointmentId },
          patientId,
          status: AppointmentStatus.BOOKED,
          slot: {
            clinicDate: lockedSlot.clinicDate,
            startTime: lockedSlot.startTime,
          },
        },
      });
      if (duplicateTime) {
        throw new DuplicateBookingError(
          APPOINTMENT_ERROR_CODES.DUPLICATE_TIME_BOOKING,
          'You already have an appointment booked at this date and time',
        );
      }

      await assertNoOtherBookingOnDayTx(
        tx,
        patientId,
        lockedSlot.clinicDate,
        appointmentId,
      );

      await tx.appointment.update({
        where: { id: appointmentId },
        data: {
          slotId: lockedSlot.id,
          status: AppointmentStatus.BOOKED,
          wasRescheduled: true,
          rescheduleDeadline: null,
          delayNotifiedAt: null,
          rescheduleReminderSentAt: null,
        },
      });

      return lockedSlot;
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      throw new SlotUnavailableError();
    }
    throw error;
  }

  // Cancel old date's queue entry and issue a new queue entry for the new slot
  try {
    const previousEntry = await prisma.queueEntry.findFirst({
      where: { appointmentId },
      select: { reasonForVisit: true },
      orderBy: { queueNumber: 'desc' },
    });

    await prisma.queueEntry.updateMany({
      where: {
        appointmentId,
        status: { in: [QueueStatus.WAITING, QueueStatus.CALLED] },
      },
      data: { status: QueueStatus.CANCELLED },
    });

    const slotDateOnly = new Date(
      `${slot.clinicDate.toISOString().slice(0, 10)}T00:00:00.000Z`,
    );
    let dailyQueue = await prisma.dailyQueue.findFirst({
      where: { clinicDate: slotDateOnly },
    });
    if (!dailyQueue) {
      dailyQueue = await prisma.dailyQueue.create({
        data: {
          clinicDate: slotDateOnly,
          isOpen: true,
          nextNumber: 1,
          fallbackServiceMinutes: DEFAULT_SERVICE_DURATION_MINUTES,
        },
      });
    }

    const allocatedQueue = await prisma.dailyQueue.update({
      where: { id: dailyQueue.id },
      data: { nextNumber: { increment: 1 } },
    });
    const nextNumber = allocatedQueue.nextNumber - 1;
    const ticketNumber = formatTicketNumber(nextNumber, QueueSource.ONLINE);
    const patientRecord = await prisma.user.findUnique({
      where: { id: patientId },
      select: { fullName: true, phoneNumber: true },
    });

    // The new ticket and the matching booking ID are saved together.
    await prisma.$transaction(async (tx) => {
      await tx.queueEntry.create({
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
          reasonForVisit: buildRescheduledReason(previousEntry?.reasonForVisit),
        },
      });
      await tx.appointment.update({
        where: { id: appointmentId },
        data: { bookingId: formatBookingId(ticketNumber, slotDateOnly) },
      });
    });
  } catch {
    // Non-blocking
  }

  try {
    await prisma.auditLog.create({
      data: {
        actorId: patientId,
        action: 'APPOINTMENT_RESCHEDULED',
        entityTable: 'appointment',
        entityId: appointmentId,
        description: 'Patient rescheduled consultation appointment',
        oldValues: {
          slotId: appointment.slotId,
          clinicDate: appointment.slot.clinicDate.toISOString().slice(0, 10),
          startTime: appointment.slot.startTime,
          endTime: appointment.slot.endTime,
        },
        newValues: {
          slotId: slot.id,
          clinicDate: slot.clinicDate.toISOString().slice(0, 10),
          startTime: slot.startTime,
          endTime: slot.endTime,
        },
      },
    });
  } catch {
    // Audit log non-blocking
  }

  await notifyBookingEvent(
    prisma,
    notifications,
    NotificationType.BOOKING_RESCHEDULE,
    appointmentId,
    slot.clinicDate,
    slot.startTime,
    patientId,
    true,
  );

  return {
    message: 'Appointment rescheduled successfully',
    appointment: {
      id: appointmentId,
      status: appointment.status,
      slot: {
        id: slot.id,
        clinicDate: slot.clinicDate.toISOString().slice(0, 10),
        startTime: slot.startTime,
        endTime: slot.endTime,
        capacity: slot.capacity,
        remainingCapacity: Math.max(
          0,
          slot.capacity - slot.appointments.length - 1,
        ),
        isBookable: slot.isBookable,
      },
    },
  };
}
