import { ConflictException, NotFoundException } from '@nestjs/common';
import {
  AccessRole,
  AppointmentStatus,
  NotificationType,
} from '@prisma/client';
import { ACTIVE_APPOINTMENT_STATUSES } from '../../common/clinic.constants';
import { isSlotPast } from '../../common/is-slot-past.util';
import { NotificationRecipientRole } from '../../notifications/notification-events';
import { NotificationsService } from '../../notifications/notifications.service';
import { PrismaService } from '../../prisma/prisma.service';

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

export function validateTargetSlot(
  slot: SlotWithBookedAppointments | null,
  patientId: number,
): asserts slot is SlotWithBookedAppointments {
  if (!slot) {
    throw new NotFoundException('Clinic slot not found');
  }
  if (isSlotPast(slot.clinicDate, slot.endTime)) {
    throw new ConflictException('This clinic slot has already expired');
  }
  if (!slot.isBookable) {
    throw new ConflictException(
      'This clinic slot is closed and not accepting bookings',
    );
  }
  if (slot.appointments.length >= slot.capacity) {
    throw new ConflictException(
      'This slot is now fully booked. Please select another slot.',
    );
  }
  if (slot.appointments.some((appt) => appt.patientId === patientId)) {
    throw new ConflictException(
      'You already have an active appointment booked for this slot',
    );
  }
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
