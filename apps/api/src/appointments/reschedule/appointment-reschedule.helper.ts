import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import {
  AppointmentStatus,
  NotificationType,
  QueueSource,
  QueueStatus,
} from '@prisma/client';
import { DEFAULT_SERVICE_DURATION_MINUTES } from '../../common/clinic.constants';
import { formatTicketNumber } from '../../common/ticket-number.util';
import { NotificationsService } from '../../notifications/notifications.service';
import { PrismaService } from '../../prisma/prisma.service';
import { RescheduleAppointmentDto } from '../dto/reschedule-appointment.dto';
import {
  notifyBookingEvent,
  validateTargetSlot,
} from '../shared/appointment.helpers';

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
  if (appointment.status !== AppointmentStatus.BOOKED) {
    throw new BadRequestException(
      'Only active booked appointments can be rescheduled',
    );
  }
  if (dto.slotId === appointment.slotId) {
    throw new BadRequestException(
      'Appointment is already booked into this slot',
    );
  }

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
      id: { not: appointmentId },
      patientId,
      status: AppointmentStatus.BOOKED,
      slot: {
        clinicDate: slot.clinicDate,
        startTime: slot.startTime,
      },
    },
  });
  if (duplicateTime) {
    throw new ConflictException(
      'You already have an appointment booked at this date and time',
    );
  }

  await prisma.appointment.update({
    where: { id: appointmentId },
    data: { slotId: slot.id },
  });

  // Cancel old date's queue entry and issue a new queue entry for the new slot
  try {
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

    await prisma.queueEntry.create({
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
        reasonForVisit: 'Rescheduled Consultation',
      },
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
