import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { AccessRole, AppointmentStatus, QueueStatus } from '@prisma/client';
import {
  ACTIVE_QUEUE_STATUSES,
  DEFAULT_SERVICE_DURATION_MINUTES,
  MAX_ACTIVE_BOOKINGS,
} from '../../common/clinic.constants';
import { isSlotPast } from '../../common/is-slot-past.util';
import {
  estimateQueueWaitMinutes,
  getAverageServiceDurationMinutes,
} from '../../common/queue-wait.util';
import { ticketsAheadFilter } from '../../common/queue-ahead.util';
import { PrismaService } from '../../prisma/prisma.service';
import {
  computeAppointmentDisplayStatus,
  isActiveAppointment,
} from '../shared/appointment.helpers';

export async function findAppointmentsFlow(
  prisma: PrismaService,
  userId: number,
  role: string,
) {
  const appointments = await prisma.appointment.findMany({
    where:
      role === AccessRole.PATIENT ? { patientId: userId, archived: false } : {},
    select: {
      id: true,
      status: true,
      wasRescheduled: true,
      rescheduleDeadline: true,
      createdAt: true,
      archived: true,
      bookingId: true,
      patient: {
        select: {
          id: true,
          fullName: true,
          affiliation: true,
        },
      },
      slot: {
        select: {
          id: true,
          clinicDate: true,
          startTime: true,
          endTime: true,
          capacity: true,
          isBookable: true,
        },
      },
      // Every status is loaded so finished bookings keep their ticket number.
      queueEntries: {
        orderBy: [{ queueNumber: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          ticketNumber: true,
          queueNumber: true,
          createdAt: true,
          status: true,
          completedAt: true,
          dailyQueueId: true,
          roomNumber: true,
          dailyQueue: {
            select: {
              fallbackServiceMinutes: true,
            },
          },
        },
      },
    },
    orderBy: [
      { slot: { clinicDate: 'desc' } },
      { slot: { startTime: 'desc' } },
    ],
  });
  const now = new Date();

  const seenSingleCapacitySlots = new Set<number>();
  const visibleAppointments =
    role === AccessRole.PATIENT
      ? appointments
      : appointments.filter((appt) => {
          if (
            appt.status !== AppointmentStatus.BOOKED ||
            appt.slot.capacity > 1
          ) {
            return true;
          }
          if (seenSingleCapacitySlots.has(appt.slot.id)) {
            return false;
          }
          seenSingleCapacitySlots.add(appt.slot.id);
          return true;
        });

  const isActiveEntry = (entry: { status: QueueStatus }): boolean =>
    (ACTIVE_QUEUE_STATUSES as readonly QueueStatus[]).includes(entry.status);

  const activeQueueIds = new Set(
    visibleAppointments.flatMap((appointment) =>
      appointment.queueEntries
        .filter(isActiveEntry)
        .map((entry) => entry.dailyQueueId),
    ),
  );
  const completedTicketsByQueue = new Map<
    number,
    { consultationStartedAt: Date | null; completedAt: Date | null }[]
  >();
  await Promise.all(
    [...activeQueueIds].map(async (queueId) => {
      const completedTickets = await prisma.queueEntry.findMany({
        where: { dailyQueueId: queueId, status: QueueStatus.COMPLETED },
        select: {
          consultationStartedAt: true,
          completedAt: true,
        },
      });
      completedTicketsByQueue.set(queueId, completedTickets);
    }),
  );

  const formattedAppointments = await Promise.all(
    visibleAppointments.map(async (appt) => {
      const isPast = isSlotPast(appt.slot.clinicDate, appt.slot.endTime, now);
      const activeEntries = isPast
        ? []
        : appt.queueEntries.filter(isActiveEntry);
      // The newest entry holds the booking's ticket, active or not.
      const latestEntry = [...appt.queueEntries].sort((a, b) => b.id - a.id)[0];
      const reservedQueueEntries = await Promise.all(
        activeEntries.map(async (activeEntry) => {
          const ticketsAhead = await prisma.queueEntry.count({
            where: {
              dailyQueueId: activeEntry.dailyQueueId,
              status: { in: [...ACTIVE_QUEUE_STATUSES] },
              ...ticketsAheadFilter(
                {
                  queueNumber: activeEntry.queueNumber,
                  createdAt: activeEntry.createdAt,
                  slot: appt.slot,
                },
                now,
              ),
            },
          });
          const fallbackMinutes =
            activeEntry.dailyQueue?.fallbackServiceMinutes ??
            DEFAULT_SERVICE_DURATION_MINUTES;
          return {
            id: activeEntry.id,
            ticketNumber: activeEntry.ticketNumber,
            queueNumber: activeEntry.queueNumber,
            status: activeEntry.status,
            roomNumber: activeEntry.roomNumber,
            positionInQueue: ticketsAhead + 1,
            estimatedWaitMinutes: estimateQueueWaitMinutes(
              ticketsAhead,
              getAverageServiceDurationMinutes(
                completedTicketsByQueue.get(activeEntry.dailyQueueId) ?? [],
                fallbackMinutes,
              ) ?? fallbackMinutes,
            ),
          };
        }),
      );

      return {
        id: appt.id,
        status: appt.status,
        displayStatus: computeAppointmentDisplayStatus(
          appt.status,
          appt.slot,
          latestEntry?.completedAt ?? null,
          now,
          {
            wasRescheduled: appt.wasRescheduled,
            rescheduleDeadline: appt.rescheduleDeadline,
          },
        ),
        wasRescheduled: appt.wasRescheduled,
        rescheduleDeadline: appt.rescheduleDeadline,
        createdAt: appt.createdAt,
        archived: appt.archived,
        bookingId: appt.bookingId,
        patient: appt.patient,
        reservedQueueEntry: reservedQueueEntries[0] ?? null,
        reservedQueueEntries,
        ticketNumber: latestEntry?.ticketNumber ?? null,
        slot: {
          id: appt.slot.id,
          clinicDate: appt.slot.clinicDate.toISOString().slice(0, 10),
          startTime: appt.slot.startTime,
          endTime: appt.slot.endTime,
          capacity: appt.slot.capacity,
          isBookable: appt.slot.isBookable,
          isExpired: isPast,
        },
      };
    }),
  );

  return {
    appointments: formattedAppointments,
    ...(role === AccessRole.PATIENT
      ? {
          activeBookingCount: appointments.filter((appointment) =>
            isActiveAppointment(appointment, now),
          ).length,
          maxActiveBookings: MAX_ACTIVE_BOOKINGS,
        }
      : {}),
  };
}

export async function findAppointmentFlow(
  prisma: PrismaService,
  userId: number,
  role: string,
  appointmentId: number,
) {
  const appointment = await prisma.appointment.findUnique({
    where: { id: appointmentId },
    select: {
      id: true,
      patientId: true,
      status: true,
      wasRescheduled: true,
      rescheduleDeadline: true,
      createdAt: true,
      patient: {
        select: {
          id: true,
          fullName: true,
          affiliation: true,
        },
      },
      slot: {
        select: {
          id: true,
          clinicDate: true,
          startTime: true,
          endTime: true,
          capacity: true,
          isBookable: true,
        },
      },
      queueEntries: {
        orderBy: { id: 'desc' },
        take: 1,
        select: { completedAt: true },
      },
    },
  });

  if (!appointment) {
    throw new NotFoundException('Appointment not found');
  }

  const hasStaffAccess =
    role === AccessRole.STAFF || role === AccessRole.ADMIN;
  if (!hasStaffAccess && appointment.patientId !== userId) {
    throw new ForbiddenException(
      'You are not authorized to view this appointment',
    );
  }

  return {
    appointment: {
      id: appointment.id,
      status: appointment.status,
      displayStatus: computeAppointmentDisplayStatus(
        appointment.status,
        appointment.slot,
        appointment.queueEntries[0]?.completedAt ?? null,
        new Date(),
        {
          wasRescheduled: appointment.wasRescheduled,
          rescheduleDeadline: appointment.rescheduleDeadline,
        },
      ),
      wasRescheduled: appointment.wasRescheduled,
      rescheduleDeadline: appointment.rescheduleDeadline,
      createdAt: appointment.createdAt,
      patient: appointment.patient,
      slot: {
        id: appointment.slot.id,
        clinicDate: appointment.slot.clinicDate.toISOString().slice(0, 10),
        startTime: appointment.slot.startTime,
        endTime: appointment.slot.endTime,
        capacity: appointment.slot.capacity,
        isBookable: appointment.slot.isBookable,
      },
    },
  };
}
