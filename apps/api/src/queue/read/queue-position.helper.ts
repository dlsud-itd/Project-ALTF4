import { NotFoundException } from '@nestjs/common';
import { AppointmentStatus, NotificationType, QueueSource, QueueStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { NotificationRecipientRole } from '../../notifications/notification-events';
import { ACTIVE_QUEUE_STATUSES } from '../../common/clinic.constants';
import { getManilaDateTime, isSlotPast } from '../../common/is-slot-past.util';
import { findClosingTime } from '../../common/clinic-hours';
import { entriesAheadFilter } from '../../common/queue-ahead.util';
import {
  estimateWaitFromQueue,
  getAverageServiceDurationMinutes,
  isQueueRunningLate,
} from '../../common/queue-wait.util';
import { QueueEventsService } from '../queue-events.service';
import { QueueLifecycleService } from '../queue-lifecycle.service';
import { notifyActiveStaffInApp } from '../notifications/queue-staff-notification.helper';

// Sentinel: averaging helper reports unknown wait instead of guessing.
export const NO_FALLBACK = 0;

export type QueueAppointmentReference = {
  status?: AppointmentStatus;
  slotId?: number;
  slot?: {
    clinicDate?: Date;
    startTime?: string;
    endTime?: string;
    capacity?: number;
  } | null;
} | null;

export function isQueueBookingExpired(
  appointment: QueueAppointmentReference | undefined,
  now: Date = new Date(),
): boolean {
  if (!appointment) {
    return false;
  }
  if (appointment.status && appointment.status !== AppointmentStatus.BOOKED) {
    return true;
  }
  if (
    appointment.slot?.clinicDate &&
    appointment.slot.endTime !== undefined &&
    isSlotPast(appointment.slot.clinicDate, appointment.slot.endTime, now)
  ) {
    return true;
  }
  return false;
}

export function toLocalDateStr(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export async function getOrderedWaitingEntriesFlow(
  prisma: PrismaService,
  queueId: number,
  queueClinicDate?: Date,
) {
  const now = new Date();
  const todayStr = toLocalDateStr(now);
  let targetDateStr = todayStr;
  if (queueClinicDate) {
    targetDateStr = queueClinicDate.toISOString().split('T')[0];
  } else {
    const q = await prisma.dailyQueue.findUnique({
      where: { id: queueId },
      select: { clinicDate: true },
    });
    if (q?.clinicDate) targetDateStr = q.clinicDate.toISOString().split('T')[0];
  }

  const entries = await prisma.queueEntry.findMany({
    where: { dailyQueueId: queueId, status: QueueStatus.WAITING },
    orderBy: [{ createdAt: 'asc' }, { queueNumber: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      queueNumber: true,
      source: true,
      ticketNumber: true,
      status: true,
      firstName: true,
      lastName: true,
      reasonForVisit: true,
      appointment: {
        select: {
          status: true,
          slotId: true,
          slot: {
            select: {
              clinicDate: true,
              endTime: true,
              capacity: true,
            },
          },
        },
      },
    },
  });

  const seenSingleCapacitySlots = new Set<number>();
  return entries.filter((entry) => {
    const appt = (
      entry as {
        appointment?: QueueAppointmentReference;
      }
    ).appointment;
    if (!appt) return true;
    if (isQueueBookingExpired(appt, now)) return false;
    const apptDate = appt.slot?.clinicDate;
    if (apptDate) {
      const apptDateStr = apptDate.toISOString().split('T')[0];
      if (apptDateStr !== targetDateStr || apptDateStr !== todayStr) {
        return false;
      }
    }
    if (appt.slotId && (appt.slot?.capacity ?? 1) <= 1) {
      if (seenSingleCapacitySlots.has(appt.slotId)) {
        return false;
      }
      seenSingleCapacitySlots.add(appt.slotId);
    }
    return true;
  });
}

export async function expireCalledEntriesFlow(
  deps: {
    prisma: PrismaService;
    events: QueueEventsService;
    lifecycle: QueueLifecycleService;
    notifications?: NotificationsService;
  },
  queueId: number,
  now = new Date(),
  gracePeriodMs = 3 * 60 * 1000,
): Promise<string[]> {
  const { prisma, events, lifecycle, notifications } = deps;
  const legacyCutoff = new Date(now.getTime() - gracePeriodMs);
  const calledCandidates = await prisma.queueEntry.findMany({
    where: {
      dailyQueueId: queueId,
      status: QueueStatus.CALLED,
      OR: [
        { graceExpiresAt: { lte: now } },
        { graceExpiresAt: null, calledAt: { lte: legacyCutoff } },
        { appointment: { isNot: null } },
      ],
    },
    select: {
      id: true,
      ticketNumber: true,
      calledAt: true,
      graceExpiresAt: true,
      appointment: {
        select: {
          status: true,
          slot: { select: { clinicDate: true, endTime: true } },
        },
      },
    },
  });
  const expiredEntries = (calledCandidates ?? []).filter((entry) => {
    const typed = entry as {
      id: number;
      ticketNumber: string;
      calledAt?: Date | null;
      graceExpiresAt?: Date | null;
      appointment?: QueueAppointmentReference;
    };
    if (typed.graceExpiresAt && typed.graceExpiresAt.getTime() <= now.getTime()) {
      return true;
    }
    if (
      !typed.graceExpiresAt &&
      (!typed.calledAt || typed.calledAt.getTime() <= legacyCutoff.getTime())
    ) {
      return true;
    }
    return isQueueBookingExpired(typed.appointment, now);
  });
  const newlyNoShowTickets: string[] = [];

  for (const entry of expiredEntries) {
    const updated = await prisma.$transaction((tx) =>
      lifecycle.transitionEntry(tx, {
        queueId,
        entryId: entry.id,
        requestedStatus: QueueStatus.NO_SHOW,
        now,
        ignoreConcurrentChange: true,
      }),
    );
    if (!updated) continue;

    newlyNoShowTickets.push(updated.ticketNumber);
    await emitAndNotifyNoShow(
      deps,
      queueId,
      {
        id: updated.id,
        patientId: updated.patientId,
        phoneNumber: updated.phoneNumber,
        email: updated.email,
        firstName: updated.firstName,
        ticketNumber: updated.ticketNumber,
        noShowAt: updated.noShowAt,
      },
      now,
    );
  }
  return newlyNoShowTickets;
}

export async function sweepOverdueEntriesFlow(
  deps: {
    prisma: PrismaService;
    events: QueueEventsService;
    lifecycle: QueueLifecycleService;
    notifications?: NotificationsService;
  },
  now = new Date(),
  gracePeriodMs = 3 * 60 * 1000,
): Promise<{ expiredCalledCount: number; expiredBookingCount: number }> {
  const { prisma } = deps;
  const legacyCutoff = new Date(now.getTime() - gracePeriodMs);

  const calledQueues = await prisma.queueEntry.findMany({
    where: {
      status: QueueStatus.CALLED,
      OR: [
        { graceExpiresAt: { lte: now } },
        { graceExpiresAt: null, calledAt: { lte: legacyCutoff } },
        { appointment: { isNot: null } },
      ],
    },
    select: { dailyQueueId: true },
  });

  const uniqueQueueIds = Array.from(
    new Set((calledQueues ?? []).map((row) => row.dailyQueueId)),
  );
  let expiredCalledCount = 0;
  for (const queueId of uniqueQueueIds) {
    const expiredTickets = await expireCalledEntriesFlow(
      deps,
      queueId,
      now,
      gracePeriodMs,
    );
    expiredCalledCount += expiredTickets.length;
  }

  let expiredBookingCount = 0;
  if (!prisma.appointment?.findMany) {
    return { expiredCalledCount, expiredBookingCount };
  }

  const bookedAppointments = await prisma.appointment.findMany({
    where: { status: AppointmentStatus.BOOKED },
    select: {
      id: true,
      slot: { select: { clinicDate: true, endTime: true } },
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

  const overdueAppointments = (bookedAppointments ?? []).filter((appt) => {
    if (!isSlotPast(appt.slot.clinicDate, appt.slot.endTime, now)) {
      return false;
    }
    return !appt.queueEntries.some(
      (entry) =>
        entry.status === QueueStatus.IN_CONSULTATION ||
        entry.status === QueueStatus.COMPLETED,
    );
  });

  for (const appt of overdueAppointments) {
    const expiredQueueEntries = await prisma.$transaction(async (tx) => {
      const updatedAppt = await tx.appointment.updateMany({
        where: { id: appt.id, status: AppointmentStatus.BOOKED },
        data: { status: AppointmentStatus.NO_SHOW },
      });
      if (updatedAppt.count !== 1) {
        return [];
      }

      const transitioned: {
        id: number;
        dailyQueueId: number;
        ticketNumber: string;
        patientId: number | null;
        phoneNumber: string | null;
        email: string | null;
        firstName: string | null;
      }[] = [];

      for (const entry of appt.queueEntries) {
        if (
          entry.status !== QueueStatus.WAITING &&
          entry.status !== QueueStatus.CALLED
        ) {
          continue;
        }
        const changed = await tx.queueEntry.updateMany({
          where: {
            id: entry.id,
            status: { in: [QueueStatus.WAITING, QueueStatus.CALLED] },
          },
          data: {
            status: QueueStatus.NO_SHOW,
            noShowAt: now,
            graceExpiresAt: null,
          },
        });
        if (changed.count === 1) {
          await tx.queueStatusHistory.create({
            data: { queueEntryId: entry.id, status: QueueStatus.NO_SHOW },
          });
          transitioned.push({
            id: entry.id,
            dailyQueueId: entry.dailyQueueId,
            ticketNumber: entry.ticketNumber,
            patientId: entry.patientId,
            phoneNumber: entry.phoneNumber,
            email: entry.email,
            firstName: entry.firstName,
          });
        }
      }

      return transitioned;
    });

    if (expiredQueueEntries.length > 0) {
      expiredBookingCount += 1;
      for (const entry of expiredQueueEntries) {
        await emitAndNotifyNoShow(
          deps,
          entry.dailyQueueId,
          {
            id: entry.id,
            patientId: entry.patientId,
            phoneNumber: entry.phoneNumber,
            email: entry.email,
            firstName: entry.firstName,
            ticketNumber: entry.ticketNumber,
            noShowAt: now,
          },
          now,
        );
      }
    }
  }

  return { expiredCalledCount, expiredBookingCount };
}

async function emitAndNotifyNoShow(
  deps: {
    prisma: PrismaService;
    events: QueueEventsService;
    notifications?: NotificationsService;
  },
  queueId: number,
  entry: {
    id: number;
    patientId?: number | null;
    phoneNumber?: string | null;
    email?: string | null;
    firstName?: string | null;
    ticketNumber: string;
    noShowAt?: Date | null;
  },
  now: Date,
): Promise<void> {
  const { prisma, events, notifications } = deps;
  events.emit(queueId, 'queue:updated', {
    queueId,
    queueEntryId: entry.id,
    ticketNumber: entry.ticketNumber,
    status: QueueStatus.NO_SHOW,
    timestamp: now.toISOString(),
    noShowAt: entry.noShowAt?.toISOString() ?? null,
  });

  if (notifications) {
    await notifyNoShow(notifications, entry);
    await notifyActiveStaffInApp(prisma, notifications, {
      type: NotificationType.QUEUE_STATUS_UPDATE,
      context: {
        queueEntryId: entry.id,
        ticketNumber: entry.ticketNumber,
        status: QueueStatus.NO_SHOW,
      },
    });
  }
}

export async function getQueuePositionAndWaitFlow(
  prisma: PrismaService,
  queueId: number,
  entryId: number,
) {
  const entry = await prisma.queueEntry.findUnique({
    where: { id: entryId },
    select: {
      queueNumber: true,
      appointment: {
        select: { slot: { select: { clinicDate: true, startTime: true } } },
      },
    },
  });
  if (!entry) throw new NotFoundException('Queue entry not found');

  const [entriesAhead, completedTickets] = await Promise.all([
    prisma.queueEntry.findMany({
      where: {
        dailyQueueId: queueId,
        status: { in: [...ACTIVE_QUEUE_STATUSES] },
        queueNumber: { lt: entry.queueNumber },
        ...entriesAheadFilter(entry.appointment?.slot),
      },
      select: { status: true, calledAt: true, consultationStartedAt: true },
      orderBy: [{ queueNumber: 'asc' }],
    }),
    prisma.queueEntry.findMany({
      where: { dailyQueueId: queueId, status: QueueStatus.COMPLETED },
      select: { consultationStartedAt: true, completedAt: true },
    }),
  ]);

  const serviceDurationMinutes = getAverageServiceDurationMinutes(
    completedTickets,
    NO_FALLBACK,
  );
  const position = entriesAhead.length + 1;
  const estimatedWaitMinutes = estimateWaitFromQueue(
    entriesAhead,
    serviceDurationMinutes,
  );
  const isRunningLate = isQueueRunningLate(
    entriesAhead,
    serviceDurationMinutes,
  );

  return { position, estimatedWaitMinutes, isRunningLate };
}

async function notifyNoShow(
  notifications: NotificationsService,
  updated: {
    id: number;
    patientId?: number | null;
    phoneNumber?: string | null;
    email?: string | null;
    firstName?: string | null;
    ticketNumber: string;
  },
): Promise<void> {
  try {
    const event = {
      type: NotificationType.QUEUE_STATUS_UPDATE,
      context: {
        queueEntryId: updated.id,
        ticketNumber: updated.ticketNumber,
        status: QueueStatus.NO_SHOW,
      },
    };
    if (updated.patientId) {
      await notifications.createForRecipients(event, {
        [NotificationRecipientRole.PATIENT]: [updated.patientId],
      });
    } else {
      if (updated.phoneNumber) {
        await notifications.notifyWalkInSms(updated.phoneNumber, event);
      }
      if (updated.email) {
        await notifications.notifyWalkInEmail(
          updated.email,
          updated.firstName ?? null,
          event,
        );
      }
    }
  } catch {
    // Notifications are non-blocking
  }
}

// Walk-ins do not carry over: those still waiting once the clinic has closed,
// or left over from an earlier day, are cancelled.
export async function cancelEndedWalkInsFlow(
  deps: { prisma: PrismaService; events: QueueEventsService },
  now: Date = new Date(),
): Promise<number> {
  const { prisma, events } = deps;
  const [today, clock] = getManilaDateTime(now).split('T');
  const hasClosed = clock.slice(0, 5) >= (await findClosingTime(prisma));
  const todayDate = new Date(`${today}T00:00:00.000Z`);

  const leftovers = await prisma.queueEntry.findMany({
    where: {
      status: QueueStatus.WAITING,
      source: { in: [QueueSource.WALK_IN, QueueSource.STAFF_GENERATED] },
      appointmentId: null,
      dailyQueue: { clinicDate: hasClosed ? { lte: todayDate } : { lt: todayDate } },
    },
    select: { id: true, dailyQueueId: true, ticketNumber: true },
  });

  let cancelled = 0;
  for (const entry of leftovers) {
    const done = await prisma.$transaction(async (tx) => {
      const changed = await tx.queueEntry.updateMany({
        where: { id: entry.id, status: QueueStatus.WAITING },
        data: { status: QueueStatus.CANCELLED, cancelledAt: now },
      });
      if (changed.count !== 1) return false;
      await tx.queueStatusHistory.create({
        data: { queueEntryId: entry.id, status: QueueStatus.CANCELLED },
      });
      return true;
    });
    if (done) {
      cancelled += 1;
      events.emit(entry.dailyQueueId, 'queue:updated', {
        queueId: entry.dailyQueueId,
        queueEntryId: entry.id,
        ticketNumber: entry.ticketNumber,
        status: QueueStatus.CANCELLED,
        timestamp: now.toISOString(),
      });
    }
  }
  return cancelled;
}
