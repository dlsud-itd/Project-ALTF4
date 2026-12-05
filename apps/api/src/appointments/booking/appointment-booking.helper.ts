import { ConflictException } from '@nestjs/common';
import {
  AppointmentStatus,
  NotificationType,
  Prisma,
  QueueStatus,
} from '@prisma/client';
import {
  ACTIVE_APPOINTMENT_STATUSES,
  MAX_ACTIVE_BOOKINGS,
} from '../../common/clinic.constants';
import { AdminNotificationsService } from '../../notifications/admin/admin-notifications.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { PrismaService } from '../../prisma/prisma.service';
import { QueueEventsService } from '../../queue/queue-events.service';
import { CreateAppointmentDto } from '../dto/create-appointment.dto';
import {
  APPOINTMENT_ERROR_CODES,
  DuplicateBookingError,
  SlotUnavailableError,
} from '../shared/appointment.errors';
import {
  assertNoOtherBookingOnDayTx,
  isActiveAppointment,
  lockAndValidateSlotTx,
  notifyBookingEvent,
} from '../shared/appointment.helpers';
import { createQueueEntryForAppointmentTx } from './appointment-booking-queue.helper';

export async function bookAppointmentFlow(
  deps: {
    prisma: PrismaService;
    events: QueueEventsService;
    notifications?: NotificationsService;
    adminNotifications?: AdminNotificationsService;
  },
  patientId: number,
  dto: CreateAppointmentDto,
) {
  const { prisma, events, notifications, adminNotifications } = deps;

  let txResult;
  try {
    txResult = await prisma.$transaction(async (tx) => {
      // Lock the slot row first so concurrent patients serialize on capacity.
      const slot = await lockAndValidateSlotTx(tx, dto.slotId, patientId);

      // Lock the patient row to serialize concurrent bookings by the same patient.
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
          code: APPOINTMENT_ERROR_CODES.MAX_ACTIVE_BOOKINGS,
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
        throw new DuplicateBookingError(
          APPOINTMENT_ERROR_CODES.DUPLICATE_SLOT_BOOKING,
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
        throw new DuplicateBookingError(
          APPOINTMENT_ERROR_CODES.DUPLICATE_TIME_BOOKING,
          'You already have an appointment booked at this date and time',
        );
      }

      await assertNoOtherBookingOnDayTx(tx, patientId, slot.clinicDate);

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

      return { slot, appointment: createdAppointment, ...queueResult };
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

  const { slot, appointment, queueId, queueEntry, reservedQueueEntry } =
    txResult;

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
    true,
  );

  if (
    adminNotifications &&
    slot.appointments.length + 1 >= slot.capacity &&
    prisma.clinicSlot?.findMany
  ) {
    try {
      const daySlots = await prisma.clinicSlot.findMany({
        where: { clinicDate: slot.clinicDate, isBookable: true },
        select: {
          capacity: true,
          _count: {
            select: {
              appointments: { where: { status: AppointmentStatus.BOOKED } },
            },
          },
        },
      });
      if (
        daySlots.length > 0 &&
        daySlots.every((s) => s._count.appointments >= s.capacity)
      ) {
        const dateLabel = slot.clinicDate.toISOString().slice(0, 10);
        await adminNotifications.notifyActiveAdmins({
          type: NotificationType.ADMIN_SYSTEM_ALERT,
          context: {
            title: 'Daily capacity reached',
            summary: `All bookable clinic slots on ${dateLabel} have reached full capacity.`,
          },
        });
      }
    } catch {
      // Admin alert is non-blocking
    }
  }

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
