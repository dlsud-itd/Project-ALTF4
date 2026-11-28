import { ConflictException } from '@nestjs/common';
import { AppointmentStatus, NotificationType, QueueStatus } from '@prisma/client';
import {
  ACTIVE_APPOINTMENT_STATUSES,
  MAX_ACTIVE_BOOKINGS,
} from '../../common/clinic.constants';
import { NotificationsService } from '../../notifications/notifications.service';
import { PrismaService } from '../../prisma/prisma.service';
import { QueueEventsService } from '../../queue/queue-events.service';
import { CreateAppointmentDto } from '../dto/create-appointment.dto';
import {
  isActiveAppointment,
  notifyBookingEvent,
  validateTargetSlot,
} from '../shared/appointment.helpers';
import { createQueueEntryForAppointmentTx } from './appointment-booking-queue.helper';

export async function bookAppointmentFlow(
  deps: {
    prisma: PrismaService;
    events: QueueEventsService;
    notifications?: NotificationsService;
  },
  patientId: number,
  dto: CreateAppointmentDto,
) {
  const { prisma, events, notifications } = deps;
  const slot = await prisma.clinicSlot.findUnique({
    where: { id: dto.slotId },
    include: {
      appointments: {
        where: { status: AppointmentStatus.BOOKED },
      },
    },
  });

  validateTargetSlot(slot, patientId);

  const duplicateTime = await prisma.appointment.findFirst({
    where: {
      patientId,
      status: AppointmentStatus.BOOKED,
      slot: { clinicDate: slot.clinicDate, startTime: slot.startTime },
    },
  });
  if (duplicateTime) {
    throw new ConflictException(
      'You already have an appointment booked at this date and time',
    );
  }

  const { appointment, queueId, queueEntry, reservedQueueEntry } =
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "app_user" WHERE "id" = ${patientId} FOR UPDATE`;

      const activeAppointments = await tx.appointment.findMany({
        where: {
          patientId,
          status: { in: [...ACTIVE_APPOINTMENT_STATUSES] },
        },
        select: {
          status: true,
          slot: { select: { clinicDate: true, endTime: true } },
        },
      });
      const now = new Date();
      const activeBookingCount = activeAppointments.filter((appt) =>
        isActiveAppointment(appt, now),
      ).length;
      if (activeBookingCount >= MAX_ACTIVE_BOOKINGS) {
        throw new ConflictException({
          code: 'MAX_ACTIVE_BOOKINGS',
          message: `You have ${activeBookingCount} active bookings out of a maximum of ${MAX_ACTIVE_BOOKINGS}. Complete or cancel an appointment before booking another.`,
        });
      }

      const duplicateSlotBooking = await tx.appointment.findFirst({
        where: {
          patientId,
          slotId: slot.id,
          status: { in: [...ACTIVE_APPOINTMENT_STATUSES] },
        },
      });
      if (duplicateSlotBooking) {
        throw new ConflictException(
          'You already have an active appointment booked for this slot',
        );
      }

      const duplicateTimeBooking = await tx.appointment.findFirst({
        where: {
          patientId,
          status: { in: [...ACTIVE_APPOINTMENT_STATUSES] },
          slot: { clinicDate: slot.clinicDate, startTime: slot.startTime },
        },
      });
      if (duplicateTimeBooking) {
        throw new ConflictException(
          'You already have an appointment booked at this date and time',
        );
      }

      const createdAppointment = await tx.appointment.create({
        data: {
          patientId,
          slotId: slot.id,
          status: AppointmentStatus.BOOKED,
        },
        include: { slot: true },
      });

      const queueResult = await createQueueEntryForAppointmentTx(tx, {
        patientId,
        appointmentId: createdAppointment.id,
        clinicDate: slot.clinicDate,
        reasonForVisit: dto.reasonForVisit,
      });

      return { appointment: createdAppointment, ...queueResult };
    });

  events.emit(queueId, 'queue:updated', {
    queueId,
    queueEntryId: queueEntry.id,
    ticketNumber: queueEntry.ticketNumber,
    status: QueueStatus.WAITING,
    timestamp: queueEntry.createdAt.toISOString(),
  });

  try {
    await prisma.auditLog.create({
      data: {
        actorId: patientId,
        action: 'APPOINTMENT_BOOKED',
        entityTable: 'appointment',
        entityId: appointment.id,
        description: dto.reasonForVisit ?? 'Patient booked appointment',
        newValues: {
          slotId: slot.id,
          clinicDate: slot.clinicDate.toISOString().slice(0, 10),
          startTime: slot.startTime,
          endTime: slot.endTime,
          reasonForVisit: dto.reasonForVisit ?? null,
        },
      },
    });
  } catch {
    // Audit log non-blocking
  }

  await notifyBookingEvent(
    prisma,
    notifications,
    NotificationType.BOOKING_CONFIRMATION,
    appointment.id,
    slot.clinicDate,
    slot.startTime,
    patientId,
    false,
  );

  return {
    message: 'Appointment booked successfully',
    appointment: {
      id: appointment.id,
      status: appointment.status,
      createdAt: appointment.createdAt,
      reasonForVisit: dto.reasonForVisit ?? null,
      reservedQueueEntry,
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
