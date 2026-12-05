import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  AppointmentStatus,
  NotificationType,
  QueueStatus,
} from '@prisma/client';
import {
  RESCHEDULE_REMINDER_DAY,
  RESCHEDULE_WINDOW_DAYS,
  UNSERVED_SLOT_GRACE_MINUTES,
} from '../../common/clinic.constants';
import {
  getManilaCalendarDate,
  isSlotPast,
  isSlotPastGrace,
} from '../../common/is-slot-past.util';
import { toTwelveHour } from '../../common/clinic-hours';
import { NotificationRecipientRole } from '../../notifications/notification-events';
import { NotificationsService } from '../../notifications/notifications.service';
import { PrismaService } from '../../prisma/prisma.service';
import { QueueEventsService } from '../queue-events.service';
import { CallNextDto } from '../dto/call-next.dto';

const MS_PER_DAY = 86_400_000;
const CALL_GRACE_MS = 3 * 60 * 1000;

export type MissedDeps = {
  prisma: PrismaService;
  events: QueueEventsService;
  notifications?: NotificationsService;
};

function formatSlotWindow(startTime: string, endTime: string): string {
  return `${toTwelveHour(startTime)} - ${toTwelveHour(endTime)}`;
}

async function notifyPatientAppointment(
  notifications: NotificationsService | undefined,
  patientId: number,
  type:
    | typeof NotificationType.APPOINTMENT_DELAY
    | typeof NotificationType.NEEDS_RESCHEDULE
    | typeof NotificationType.RESCHEDULE_REMINDER,
  context: {
    appointmentId: number;
    appointmentDate: string;
    appointmentTime: string;
  },
): Promise<void> {
  if (!notifications) {
    return;
  }
  try {
    await notifications.createForRecipients(
      { type, context } as Parameters<typeof notifications.createForRecipients>[0],
      { [NotificationRecipientRole.PATIENT]: [patientId] },
    );
  } catch {
    // Non-blocking notification
  }
}

export async function carryOverAppointmentFlow(
  deps: MissedDeps,
  appointmentId: number,
  now: Date = new Date(),
): Promise<{ carriedOver: boolean; newSlotId?: number }> {
  const { prisma, events } = deps;
  const appointment = await prisma.appointment.findUnique({
    where: { id: appointmentId },
    include: {
      slot: true,
      queueEntries: {
        where: { status: QueueStatus.WAITING },
        select: { id: true, dailyQueueId: true, ticketNumber: true },
      },
    },
  });
  if (!appointment || appointment.status !== AppointmentStatus.BOOKED) {
    return { carriedOver: false };
  }

  // A patient with another visit still coming that day is not moved on top of it.
  const otherSameDay = await prisma.appointment.findMany({
    where: {
      id: { not: appointmentId },
      patientId: appointment.patientId,
      status: AppointmentStatus.BOOKED,
      slot: { clinicDate: appointment.slot.clinicDate },
    },
    select: { slot: { select: { clinicDate: true, endTime: true } } },
  });
  if (
    (otherSameDay ?? []).some(
      (other) =>
        other.slot && !isSlotPast(other.slot.clinicDate, other.slot.endTime, now),
    )
  ) {
    return { carriedOver: false };
  }

  const candidateSlots = await prisma.clinicSlot.findMany({
    where: {
      clinicDate: appointment.slot.clinicDate,
      startTime: { gte: appointment.slot.endTime },
      isBookable: true,
      id: { not: appointment.slotId },
    },
    include: {
      appointments: {
        where: { status: AppointmentStatus.BOOKED },
        select: { id: true },
      },
    },
    orderBy: [{ startTime: 'asc' }],
  });

  const nextSlot = candidateSlots.find(
    (s) =>
      !isSlotPast(s.clinicDate, s.endTime, now) &&
      s.appointments.length < s.capacity,
  );
  if (!nextSlot) {
    return { carriedOver: false };
  }

  const updated = await prisma.appointment.updateMany({
    where: { id: appointmentId, status: AppointmentStatus.BOOKED },
    data: {
      slotId: nextSlot.id,
      wasRescheduled: true,
      delayNotifiedAt: null,
    },
  });
  if (updated.count !== 1) {
    return { carriedOver: false };
  }

  const entry = appointment.queueEntries[0];
  if (entry) {
    events.emit(entry.dailyQueueId, 'queue:updated', {
      queueId: entry.dailyQueueId,
      queueEntryId: entry.id,
      ticketNumber: entry.ticketNumber,
      status: QueueStatus.WAITING,
      timestamp: now.toISOString(),
    });
  }
  return { carriedOver: true, newSlotId: nextSlot.id };
}

export async function moveAppointmentToNeedsRescheduleFlow(
  deps: MissedDeps,
  appointmentId: number,
  now: Date = new Date(),
): Promise<boolean> {
  const { prisma, events, notifications } = deps;
  const appointment = await prisma.appointment.findUnique({
    where: { id: appointmentId },
    include: {
      slot: true,
      queueEntries: {
        where: { status: { in: [QueueStatus.WAITING, QueueStatus.CALLED] } },
        select: { id: true, dailyQueueId: true, ticketNumber: true },
      },
    },
  });
  if (!appointment || appointment.status !== AppointmentStatus.BOOKED) {
    return false;
  }

  const deadline = new Date(now.getTime() + RESCHEDULE_WINDOW_DAYS * MS_PER_DAY);
  const changed = await prisma.$transaction(async (tx) => {
    const res = await tx.appointment.updateMany({
      where: { id: appointmentId, status: AppointmentStatus.BOOKED },
      data: {
        status: AppointmentStatus.NEEDS_RESCHEDULE,
        rescheduleDeadline: deadline,
      },
    });
    if (res.count !== 1) {
      return false;
    }

    for (const entry of appointment.queueEntries) {
      const entryRes = await tx.queueEntry.updateMany({
        where: {
          id: entry.id,
          status: { in: [QueueStatus.WAITING, QueueStatus.CALLED] },
        },
        data: {
          status: QueueStatus.CANCELLED,
          cancelledAt: now,
          graceExpiresAt: null,
        },
      });
      if (entryRes.count === 1) {
        await tx.queueStatusHistory.create({
          data: { queueEntryId: entry.id, status: QueueStatus.CANCELLED },
        });
      }
    }
    return true;
  });

  if (!changed) {
    return false;
  }

  for (const entry of appointment.queueEntries) {
    events.emit(entry.dailyQueueId, 'queue:updated', {
      queueId: entry.dailyQueueId,
      queueEntryId: entry.id,
      ticketNumber: entry.ticketNumber,
      status: QueueStatus.CANCELLED,
      timestamp: now.toISOString(),
    });
  }

  await notifyPatientAppointment(
    notifications,
    appointment.patientId,
    NotificationType.NEEDS_RESCHEDULE,
    {
      appointmentId: appointment.id,
      appointmentDate: appointment.slot.clinicDate.toISOString().slice(0, 10),
      appointmentTime: formatSlotWindow(
        appointment.slot.startTime,
        appointment.slot.endTime,
      ),
    },
  );
  return true;
}

export async function handleOverdueUnservedAppointmentsFlow(
  deps: MissedDeps,
  now: Date = new Date(),
): Promise<number> {
  const { prisma, notifications } = deps;
  if (!prisma.appointment?.findMany) {
    return 0;
  }

  const bookedAppointments = await prisma.appointment.findMany({
    where: { status: AppointmentStatus.BOOKED },
    select: {
      id: true,
      patientId: true,
      delayNotifiedAt: true,
      slot: {
        select: { id: true, clinicDate: true, startTime: true, endTime: true },
      },
      queueEntries: {
        select: {
          id: true,
          dailyQueueId: true,
          ticketNumber: true,
          status: true,
          patientId: true,
          phoneNumber: true,
          email: true,
          firstName: true,
        },
      },
    },
  });

  let processedCount = 0;
  for (const appt of bookedAppointments ?? []) {
    if (!isSlotPast(appt.slot.clinicDate, appt.slot.endTime, now)) {
      continue;
    }
    const hasInServiceOrDone = appt.queueEntries.some(
      (e) =>
        e.status === QueueStatus.IN_CONSULTATION ||
        e.status === QueueStatus.COMPLETED,
    );
    if (hasInServiceOrDone) {
      continue;
    }

    const hasWaiting = appt.queueEntries.some(
      (e) => e.status === QueueStatus.WAITING,
    );

    // Never called (still WAITING): carried over as soon as the slot ends, or
    // NEEDS_RESCHEDULE when no later slot today has room.
    if (hasWaiting) {
      const carried = await carryOverAppointmentFlow(deps, appt.id, now);
      if (!carried.carriedOver) {
        const moved = await moveAppointmentToNeedsRescheduleFlow(
          deps,
          appt.id,
          now,
        );
        if (moved) {
          processedCount += 1;
        }
      } else {
        processedCount += 1;
        // Tells the patient their original time was missed by the clinic.
        await notifyPatientAppointment(
          notifications,
          appt.patientId,
          NotificationType.APPOINTMENT_DELAY,
          {
            appointmentId: appt.id,
            appointmentDate: appt.slot.clinicDate.toISOString().slice(0, 10),
            appointmentTime: formatSlotWindow(
              appt.slot.startTime,
              appt.slot.endTime,
            ),
          },
        );
      }
      continue;
    }

    // No WAITING entry (e.g. already CALLED and timed out as NO_SHOW): straight to NO_SHOW (no reschedule offer).
    const updatedAppt = await prisma.appointment.updateMany({
      where: { id: appt.id, status: AppointmentStatus.BOOKED },
      data: { status: AppointmentStatus.NO_SHOW },
    });
    if (updatedAppt.count === 1) {
      processedCount += 1;
    }
  }

  return processedCount;
}

export async function processNeedsRescheduleLifecycleFlow(
  deps: MissedDeps,
  now: Date = new Date(),
): Promise<void> {
  const { prisma, notifications } = deps;
  if (!prisma.appointment?.findMany) {
    return;
  }

  const reminderThresholdMs =
    (RESCHEDULE_WINDOW_DAYS - RESCHEDULE_REMINDER_DAY) * MS_PER_DAY;

  const pendingReschedules = await prisma.appointment.findMany({
    where: {
      status: AppointmentStatus.NEEDS_RESCHEDULE,
      rescheduleReminderSentAt: null,
      rescheduleDeadline: { gt: now },
    },
    select: {
      id: true,
      patientId: true,
      rescheduleDeadline: true,
      slot: { select: { clinicDate: true, startTime: true, endTime: true } },
    },
  });

  for (const appt of pendingReschedules ?? []) {
    if (!appt.rescheduleDeadline) {
      continue;
    }
    const remainingMs = appt.rescheduleDeadline.getTime() - now.getTime();
    if (remainingMs <= reminderThresholdMs) {
      const marked = await prisma.appointment.updateMany({
        where: { id: appt.id, rescheduleReminderSentAt: null },
        data: { rescheduleReminderSentAt: now },
      });
      if (marked.count === 1) {
        await notifyPatientAppointment(
          notifications,
          appt.patientId,
          NotificationType.RESCHEDULE_REMINDER,
          {
            appointmentId: appt.id,
            appointmentDate: appt.slot.clinicDate.toISOString().slice(0, 10),
            appointmentTime: formatSlotWindow(
              appt.slot.startTime,
              appt.slot.endTime,
            ),
          },
        );
      }
    }
  }
}

export async function getMissedAppointmentsForQueueFlow(
  prisma: PrismaService,
  queueId: number,
  now: Date = new Date(),
) {
  const queue = await prisma.dailyQueue.findUnique({
    where: { id: queueId },
    select: { clinicDate: true },
  });
  if (!queue) {
    return [];
  }

  const todayStr = getManilaCalendarDate(now);
  const queueDateStr = queue.clinicDate.toISOString().slice(0, 10);
  if (queueDateStr !== todayStr) {
    return [];
  }

  const appointments = await prisma.appointment.findMany({
    where: {
      status: AppointmentStatus.BOOKED,
      slot: { clinicDate: queue.clinicDate },
      queueEntries: {
        some: { dailyQueueId: queueId, status: QueueStatus.WAITING },
      },
    },
    include: {
      patient: { select: { id: true, fullName: true } },
      slot: { select: { id: true, clinicDate: true, startTime: true, endTime: true } },
      queueEntries: {
        where: { dailyQueueId: queueId, status: QueueStatus.WAITING },
        select: { id: true, ticketNumber: true },
        take: 1,
      },
    },
    orderBy: [{ slot: { startTime: 'asc' } }],
  });

  return (appointments ?? [])
    .filter((appt) => isSlotPast(appt.slot.clinicDate, appt.slot.endTime, now))
    .map((appt) => ({
      appointment_id: appt.id,
      booking_id: appt.bookingId,
      patient_name: appt.patient.fullName,
      ticket_number: appt.queueEntries[0]?.ticketNumber ?? null,
      queue_entry_id: appt.queueEntries[0]?.id ?? null,
      start_time: appt.slot.startTime,
      end_time: appt.slot.endTime,
      in_grace_period: !isSlotPastGrace(
        appt.slot.clinicDate,
        appt.slot.endTime,
        UNSERVED_SLOT_GRACE_MINUTES,
        now,
      ),
    }));
}

export async function closeQueueAndMoveUnservedFlow(
  deps: MissedDeps,
  queueId: number,
  now: Date = new Date(),
) {
  const { prisma, events } = deps;
  const queue = await prisma.dailyQueue.findUnique({
    where: { id: queueId },
    select: { id: true, clinicDate: true, isOpen: true },
  });
  if (!queue) {
    throw new NotFoundException({
      code: 'QUEUE_NOT_FOUND',
      message: 'The target queue session was not found.',
    });
  }

  await prisma.dailyQueue.update({
    where: { id: queueId },
    data: { isOpen: false },
  });

  const unservedAppointments = await prisma.appointment.findMany({
    where: {
      status: AppointmentStatus.BOOKED,
      slot: { clinicDate: queue.clinicDate },
      queueEntries: {
        some: { dailyQueueId: queueId, status: QueueStatus.WAITING },
      },
    },
    select: { id: true },
  });

  let movedCount = 0;
  for (const appt of unservedAppointments ?? []) {
    const moved = await moveAppointmentToNeedsRescheduleFlow(
      deps,
      appt.id,
      now,
    );
    if (moved) {
      movedCount += 1;
    }
  }

  events.emit(queueId, 'queue:updated', {
    queueId,
    status: 'CLOSED',
    timestamp: now.toISOString(),
  });

  return {
    message: 'The queue is closed for today.',
    is_open: false,
    moved_to_needs_reschedule: movedCount,
  };
}

export async function callMissedAppointmentNowFlow(
  deps: MissedDeps,
  queueId: number,
  appointmentId: number,
  dto: CallNextDto,
) {
  const { prisma, events, notifications } = deps;
  const room = typeof dto.room === 'string' ? dto.room.trim() : '';
  const provider = typeof dto.provider === 'string' ? dto.provider.trim() : '';
  if (!room || room.length > 60 || !provider || provider.length > 60) {
    throw new BadRequestException({
      code: 'VALIDATION_ERROR',
      message: 'Valid room and provider are required.',
    });
  }

  const activeServing = await prisma.queueEntry.findFirst({
    where: {
      dailyQueueId: queueId,
      status: { in: [QueueStatus.CALLED, QueueStatus.IN_CONSULTATION] },
    },
    select: { id: true },
  });
  if (activeServing) {
    throw new ConflictException({
      code: 'STATION_BUSY',
      message: 'A patient is already being served at this station.',
    });
  }

  const waitingEntry = await prisma.queueEntry.findFirst({
    where: {
      dailyQueueId: queueId,
      appointmentId,
      status: QueueStatus.WAITING,
    },
    select: { id: true, ticketNumber: true, patientId: true },
  });
  if (!waitingEntry) {
    throw new NotFoundException({
      code: 'QUEUE_ENTRY_NOT_FOUND',
      message: 'No waiting queue entry found for this appointment.',
    });
  }

  const now = new Date();
  const graceExpiresAt = new Date(now.getTime() + CALL_GRACE_MS);

  const updated = await prisma.$transaction(async (tx) => {
    const res = await tx.queueEntry.updateMany({
      where: { id: waitingEntry.id, status: QueueStatus.WAITING },
      data: {
        status: QueueStatus.CALLED,
        roomNumber: room,
        provider,
        calledAt: now,
        graceExpiresAt,
      },
    });
    if (res.count !== 1) {
      throw new ConflictException({
        code: 'CONCURRENT_CLAIM',
        message: 'This patient was already called.',
      });
    }
    await tx.queueStatusHistory.create({
      data: { queueEntryId: waitingEntry.id, status: QueueStatus.CALLED },
    });
    return tx.queueEntry.findUnique({
      where: { id: waitingEntry.id },
      select: {
        id: true,
        ticketNumber: true,
        status: true,
        roomNumber: true,
        provider: true,
        calledAt: true,
        graceExpiresAt: true,
        firstName: true,
        lastName: true,
        reasonForVisit: true,
        patientId: true,
      },
    });
  });

  if (updated) {
    events.emit(queueId, 'queue:called', {
      queueId,
      queueEntryId: updated.id,
      ticketNumber: updated.ticketNumber,
      roomNumber: updated.roomNumber,
      calledAt: updated.calledAt?.toISOString() ?? now.toISOString(),
    });
    events.emit(queueId, 'queue:updated', {
      queueId,
      queueEntryId: updated.id,
      ticketNumber: updated.ticketNumber,
      status: QueueStatus.CALLED,
      timestamp: now.toISOString(),
    });
    if (notifications && updated.patientId) {
      await notifications
        .createForRecipients(
          {
            type: NotificationType.QUEUE_CALL,
            context: {
              queueEntryId: updated.id,
              ticketNumber: updated.ticketNumber,
              roomNumber: updated.roomNumber ?? undefined,
            },
          },
          { [NotificationRecipientRole.PATIENT]: [updated.patientId] },
        )
        .catch(() => undefined);
    }
  }

  return updated;
}
