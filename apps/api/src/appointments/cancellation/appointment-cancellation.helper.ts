import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { AppointmentStatus, NotificationType } from '@prisma/client';
import { isSlotPast } from '../../common/is-slot-past.util';
import { NotificationsService } from '../../notifications/notifications.service';
import { PrismaService } from '../../prisma/prisma.service';
import { QueueEventsService } from '../../queue/queue-events.service';
import { QueueLifecycleService } from '../../queue/queue-lifecycle.service';
import {
  ARCHIVABLE_APPOINTMENT_STATUSES,
  notifyBookingEvent,
} from '../shared/appointment.helpers';

export async function cancelAppointmentFlow(
  deps: {
    prisma: PrismaService;
    events: QueueEventsService;
    queueLifecycle: QueueLifecycleService;
    notifications?: NotificationsService;
  },
  patientId: number,
  appointmentId: number,
) {
  const { prisma, events, queueLifecycle, notifications } = deps;
  const appointment = await prisma.appointment.findUnique({
    where: { id: appointmentId },
    include: { slot: true },
  });

  if (!appointment) {
    throw new NotFoundException('Appointment not found');
  }
  if (appointment.patientId !== patientId) {
    throw new ForbiddenException(
      'You are not authorized to cancel this appointment',
    );
  }
  if (appointment.status !== AppointmentStatus.BOOKED) {
    throw new BadRequestException(
      'Only active booked appointments can be cancelled',
    );
  }

  const cancelledAt = new Date();
  const cancelledEntries = await queueLifecycle.cancelAppointment(
    appointmentId,
    cancelledAt,
  );
  for (const entry of cancelledEntries) {
    events.emit(entry.dailyQueueId, 'queue:updated', {
      queueId: entry.dailyQueueId,
      queueEntryId: entry.id,
      ticketNumber: entry.ticketNumber,
      status: entry.status,
      cancelledAt: cancelledAt.toISOString(),
    });
  }

  try {
    await prisma.auditLog.create({
      data: {
        actorId: patientId,
        action: 'APPOINTMENT_CANCELLED',
        entityTable: 'appointment',
        entityId: appointmentId,
        description: 'Patient cancelled consultation appointment',
      },
    });
  } catch {
    // Audit log non-blocking
  }

  await notifyBookingEvent(
    prisma,
    notifications,
    NotificationType.BOOKING_CANCELLATION,
    appointment.id,
    appointment.slot.clinicDate,
    appointment.slot.startTime,
    patientId,
    true,
  );

  return {
    message: 'Appointment cancelled successfully',
  };
}

export async function archiveAppointmentFlow(
  prisma: PrismaService,
  patientId: number,
  appointmentId: number,
) {
  const appointment = await prisma.appointment.findUnique({
    where: { id: appointmentId },
    include: { slot: true },
  });

  if (!appointment) {
    throw new NotFoundException('Appointment not found');
  }
  if (appointment.patientId !== patientId) {
    throw new ForbiddenException(
      'You are not authorized to archive this appointment',
    );
  }
  if (appointment.archived) {
    throw new BadRequestException('Appointment is already archived');
  }

  if (
    !ARCHIVABLE_APPOINTMENT_STATUSES.includes(appointment.status) ||
    !isSlotPast(appointment.slot.clinicDate, appointment.slot.endTime)
  ) {
    throw new BadRequestException(
      'Only past completed or cancelled appointments can be archived',
    );
  }

  await prisma.appointment.update({
    where: { id: appointmentId },
    data: { archived: true },
  });

  return { message: 'Appointment archived successfully' };
}
