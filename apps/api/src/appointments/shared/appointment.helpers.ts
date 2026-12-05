import { NotFoundException } from '@nestjs/common';
import {
  AccessRole,
  AppointmentStatus,
  NotificationType,
  Prisma,
} from '@prisma/client';
import {
  ACTIVE_APPOINTMENT_STATUSES,
  ACTIVE_QUEUE_STATUSES,
  OVERFLOW_BUFFER_SPOTS_PER_DAY,
} from '../../common/clinic.constants';
import { isSlotPast } from '../../common/is-slot-past.util';
import { NotificationRecipientRole } from '../../notifications/notification-events';
import { NotificationsService } from '../../notifications/notifications.service';
import { PrismaService } from '../../prisma/prisma.service';
import {
  APPOINTMENT_ERROR_CODES,
  DuplicateBookingError,
  SlotUnavailableError,
} from './appointment.errors';

export const ARCHIVABLE_APPOINTMENT_STATUSES: readonly AppointmentStatus[] = [
  AppointmentStatus.COMPLETED,
  AppointmentStatus.CANCELLED,
];

export type SlotWithBookedAppointments = {
  id: number;
  clinicDate: Date;
  startTime: string;
  endTime: string;
  capacity: number;
  isBookable: boolean;
  appointments: { patientId: number }[];
};

export type AppointmentDisplayStatus =
  | AppointmentStatus
  | 'EXPIRED'
  | 'RESCHEDULED';

export function computeAppointmentDisplayStatus(
  status: AppointmentStatus,
  slot: { clinicDate: Date; endTime: string },
  completedAt?: Date | null,
  now: Date = new Date(),
  options?: { wasRescheduled?: boolean; rescheduleDeadline?: Date | null },
): AppointmentDisplayStatus {
  if (
    status === AppointmentStatus.NEEDS_RESCHEDULE &&
    options?.rescheduleDeadline &&
    options.rescheduleDeadline <= now
  ) {
    return 'EXPIRED';
  }
  if (
    status === AppointmentStatus.BOOKED &&
    isSlotPast(slot.clinicDate, slot.endTime, now)
  ) {
    return 'EXPIRED';
  }
  if (
    status === AppointmentStatus.COMPLETED &&
    completedAt &&
    isSlotPast(slot.clinicDate, slot.endTime, completedAt)
  ) {
    return 'EXPIRED';
  }
  if (status === AppointmentStatus.BOOKED && options?.wasRescheduled) {
    return 'RESCHEDULED';
  }
  return status;
}

export function isActiveAppointment(
  appointment: {
    status: AppointmentStatus;
    slot: { clinicDate: Date; endTime: string };
  },
  now: Date,
): boolean {
  return (
    ACTIVE_APPOINTMENT_STATUSES.includes(appointment.status) &&
    !isSlotPast(appointment.slot.clinicDate, appointment.slot.endTime, now)
  );
}

/**
 * A patient holds one ticket per clinic day (also enforced by the
 * queue_entry_active_patient_guard index). Throws if another booking or active
 * ticket already covers that day.
 */
export async function assertNoOtherBookingOnDayTx(
  tx: Prisma.TransactionClient,
  patientId: number,
  clinicDate: Date,
  excludeAppointmentId?: number,
): Promise<void> {
  const sameDay = await tx.appointment.findMany({
    where: {
      patientId,
      status: { in: [...ACTIVE_APPOINTMENT_STATUSES] },
      slot: { clinicDate },
      ...(excludeAppointmentId ? { id: { not: excludeAppointmentId } } : {}),
    },
    select: {
      status: true,
      slot: { select: { clinicDate: true, endTime: true } },
    },
  });
  const now = new Date();
  const hasBooking = (sameDay ?? []).some(
    (appt) => appt.slot && isActiveAppointment(appt, now),
  );

  // Also covers walk-in tickets, which have no appointment.
  const activeTickets = await tx.queueEntry?.count?.({
    where: {
      patientId,
      status: { in: [...ACTIVE_QUEUE_STATUSES] },
      dailyQueue: { clinicDate },
      ...(excludeAppointmentId
        ? {
            OR: [
              { appointmentId: null },
              { appointmentId: { not: excludeAppointmentId } },
            ],
          }
        : {}),
    },
  });

  if (hasBooking || (activeTickets ?? 0) > 0) {
    throw new DuplicateBookingError(
      APPOINTMENT_ERROR_CODES.DUPLICATE_DAY_BOOKING,
      'You already have an appointment on this day. Please choose another date.',
    );
  }
}

export function validateTargetSlot(
  slot: SlotWithBookedAppointments | null,
  patientId: number,
): asserts slot is SlotWithBookedAppointments {
  if (!slot) {
    throw new NotFoundException('Clinic slot not found');
  }
  if (isSlotPast(slot.clinicDate, slot.endTime)) {
    throw new SlotUnavailableError('This clinic slot has already expired');
  }
  if (!slot.isBookable) {
    throw new SlotUnavailableError(
      'This clinic slot is closed and not accepting bookings',
    );
  }
  if (slot.appointments.length >= slot.capacity) {
    throw new SlotUnavailableError(
      'This slot is now fully booked. Please select another slot.',
    );
  }
  if (slot.appointments.some((appt) => appt.patientId === patientId)) {
    throw new DuplicateBookingError(
      APPOINTMENT_ERROR_CODES.DUPLICATE_SLOT_BOOKING,
      'You already have an active appointment booked for this slot',
    );
  }
}

type LockedSlotRow = {
  id: number;
  clinic_date: Date;
  start_time: string;
  end_time: string;
  capacity: number;
  is_bookable: boolean;
};

/**
 * Locks the target clinic_slot row (FOR UPDATE) so concurrent booking transactions
 * serialize at the database level before checking remaining capacity.
 */
export async function lockAndValidateSlotTx(
  tx: Prisma.TransactionClient,
  slotId: number,
  patientId: number,
  isReschedule = false,
): Promise<SlotWithBookedAppointments> {
  const lockedRows = await tx.$queryRaw<LockedSlotRow[]>`
    SELECT "id", "clinic_date", "start_time", "end_time", "capacity", "is_bookable"
    FROM "clinic_slot"
    WHERE "id" = ${slotId}
    FOR UPDATE
  `;

  const locked = Array.isArray(lockedRows) ? lockedRows[0] : undefined;
  const slot = locked
    ? {
        id: locked.id,
        clinicDate: locked.clinic_date,
        startTime: locked.start_time,
        endTime: locked.end_time,
        capacity: locked.capacity,
        isBookable: locked.is_bookable,
        appointments: [] as { patientId: number }[],
      }
    : await tx.clinicSlot.findUnique({
        where: { id: slotId },
        include: {
          appointments: {
            where: { status: AppointmentStatus.BOOKED },
            select: { patientId: true },
          },
        },
      });

  if (!slot) {
    throw new NotFoundException('Clinic slot not found');
  }

  const bookedCount =
    typeof tx.appointment.count === 'function'
      ? await tx.appointment.count({
          where: { slotId: slot.id, status: AppointmentStatus.BOOKED },
        })
      : undefined;

  if (isSlotPast(slot.clinicDate, slot.endTime)) {
    throw new SlotUnavailableError('This clinic slot has already expired');
  }
  if (!slot.isBookable) {
    throw new SlotUnavailableError(
      'This clinic slot is closed and not accepting bookings',
    );
  }
  const activeCount = bookedCount ?? slot.appointments.length;
  if (activeCount >= slot.capacity) {
    throw new SlotUnavailableError(
      'This slot is now fully booked. Please select another slot.',
    );
  }
  if (
    !isReschedule &&
    slot.capacity > OVERFLOW_BUFFER_SPOTS_PER_DAY &&
    typeof tx.clinicSlot?.findFirst === 'function'
  ) {
    const laterBookableSlot = await tx.clinicSlot.findFirst({
      where: {
        clinicDate: slot.clinicDate,
        isBookable: true,
        startTime: { gt: slot.startTime },
      },
      select: { id: true },
    });
    if (
      !laterBookableSlot &&
      activeCount >= slot.capacity - OVERFLOW_BUFFER_SPOTS_PER_DAY
    ) {
      throw new SlotUnavailableError(
        'The final spot in this slot is reserved for rescheduled patients.',
      );
    }
  }
  if (slot.appointments.some((appt) => appt.patientId === patientId)) {
    throw new DuplicateBookingError(
      APPOINTMENT_ERROR_CODES.DUPLICATE_SLOT_BOOKING,
      'You already have an active appointment booked for this slot',
    );
  }

  return {
    ...slot,
    appointments: Array.from({ length: activeCount }, () => ({
      patientId: -1,
    })),
  };
}

export async function notifyBookingEvent(
  prisma: PrismaService,
  notifications: NotificationsService | undefined,
  type:
    | typeof NotificationType.BOOKING_CONFIRMATION
    | typeof NotificationType.BOOKING_CANCELLATION
    | typeof NotificationType.BOOKING_RESCHEDULE,
  appointmentId: number,
  clinicDate: Date,
  appointmentTime: string,
  patientId: number,
  includeStaff: boolean,
): Promise<void> {
  if (!notifications) {
    return;
  }

  try {
    let staffIds: number[] = [];
    if (includeStaff && prisma.user?.findMany) {
      const staffUsers = await prisma.user.findMany({
        where: { role: AccessRole.STAFF, isActive: true },
        select: { id: true },
      });
      staffIds = staffUsers?.map((user) => user.id) ?? [];
    }

    await notifications.createForRecipients(
      {
        type,
        context: {
          appointmentId,
          appointmentDate: clinicDate.toISOString().slice(0, 10),
          appointmentTime,
        },
      },
      {
        [NotificationRecipientRole.PATIENT]: [patientId],
        ...(includeStaff
          ? { [NotificationRecipientRole.STAFF]: staffIds }
          : {}),
      },
    );
  } catch {
    // Notifications are non-blocking
  }
}
