import { NotFoundException } from '@nestjs/common';
import { AppointmentStatus, NotificationType, QueueStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { NotificationRecipientRole } from '../../notifications/notification-events';
import { ACTIVE_QUEUE_STATUSES } from '../../common/clinic.constants';
import { isSlotPast } from '../../common/is-slot-past.util';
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
): Promise<string[]> {
  const { prisma, events, lifecycle, notifications } = deps;
  const expiredEntries = await prisma.queueEntry.findMany({
    where: {
      dailyQueueId: queueId,
      status: QueueStatus.CALLED,
      graceExpiresAt: { lte: now },
    },
    select: { id: true, ticketNumber: true },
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
    events.emit(queueId, 'queue:updated', {
      queueId,
      queueEntryId: updated.id,
      ticketNumber: updated.ticketNumber,
      status: QueueStatus.NO_SHOW,
      timestamp: now.toISOString(),
      noShowAt: updated.noShowAt?.toISOString() ?? null,
    });

    if (notifications) {
      await notifyNoShow(notifications, updated);
      await notifyActiveStaffInApp(prisma, notifications, {
        type: NotificationType.QUEUE_STATUS_UPDATE,
        context: {
          queueEntryId: updated.id,
          ticketNumber: updated.ticketNumber,
          status: QueueStatus.NO_SHOW,
        },
      });
    }
  }
  return newlyNoShowTickets;
}

export async function getQueuePositionAndWaitFlow(
  prisma: PrismaService,
  queueId: number,
  entryId: number,
) {
  const entry = await prisma.queueEntry.findUnique({
    where: { id: entryId },
    select: { queueNumber: true },
  });
  if (!entry) throw new NotFoundException('Queue entry not found');

  const [entriesAhead, completedTickets] = await Promise.all([
    prisma.queueEntry.findMany({
      where: {
        dailyQueueId: queueId,
        status: { in: [...ACTIVE_QUEUE_STATUSES] },
        queueNumber: { lt: entry.queueNumber },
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
    } else if (updated.phoneNumber) {
      await notifications.notifyWalkInSms(updated.phoneNumber, event);
    }
  } catch {
    // Notifications are non-blocking
  }
}
