import { QueueSource, QueueStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { getManilaCalendarDate } from '../../common/is-slot-past.util';
import {
  estimateQueueWaitMinutes,
  getAverageServiceDurationMinutes,
} from '../../common/queue-wait.util';
import { presentServingTicket, presentWaitingTicket } from '../queue-presenter';
import { getMissedAppointmentsForQueueFlow } from '../missed/missed-appointments.helper';
import {
  NO_FALLBACK,
  QueueAppointmentReference,
  isQueueBookingExpired,
} from './queue-position.helper';

export const GRACE_PERIOD_MS = 3 * 60 * 1000;

export async function getQueueStatusFlow(
  deps: {
    prisma: PrismaService;
    getQueueOrThrow: (
      queueId: number,
    ) => Promise<{ id: number; clinicDate: Date; isOpen: boolean }>;
    expireCalledEntries: (queueId: number) => Promise<string[]>;
    getOrderedWaitingEntries: (
      queueId: number,
      clinicDate?: Date,
    ) => Promise<
      {
        id: number;
        queueNumber: number;
        source: QueueSource;
        ticketNumber: string;
        status: QueueStatus;
        firstName: string | null;
        lastName: string | null;
        reasonForVisit: string | null;
      }[]
    >;
  },
  queueId: number,
  includePatientDetails = false,
) {
  const {
    prisma,
    getQueueOrThrow,
    expireCalledEntries,
    getOrderedWaitingEntries,
  } = deps;
  const queue = await getQueueOrThrow(queueId);
  const newlyNoShowTickets = await expireCalledEntries(queueId);
  const waitingEntries = await getOrderedWaitingEntries(
    queueId,
    queue.clinicDate,
  );

  const currentServing = await prisma.queueEntry.findFirst({
    where: {
      dailyQueueId: queueId,
      status: { in: [QueueStatus.CALLED, QueueStatus.IN_CONSULTATION] },
    },
    orderBy: [{ calledAt: 'desc' }, { queueNumber: 'desc' }],
    select: {
      id: true,
      ticketNumber: true,
      status: true,
      calledAt: true,
      graceExpiresAt: true,
      roomNumber: true,
      provider: true,
      firstName: true,
      lastName: true,
      reasonForVisit: true,
      appointment: {
        select: {
          status: true,
          slot: { select: { clinicDate: true, endTime: true } },
        },
      },
    },
  });

  const now = new Date();
  const todayStr = getManilaCalendarDate(now);
  const servingAppointment = (
    currentServing as {
      appointment?: QueueAppointmentReference;
    } | null
  )?.appointment;
  const servingApptDate = servingAppointment?.slot?.clinicDate
    ?.toISOString()
    .split('T')[0];
  const validCurrentServing =
    (servingApptDate && servingApptDate !== todayStr) ||
    isQueueBookingExpired(servingAppointment, now)
      ? null
      : currentServing;

  let totalCompletedToday = 0;
  let totalNoShowsToday = 0;
  let waitingBreakdown:
    | { ONLINE: number; WALK_IN: number; STAFF_GENERATED: number }
    | undefined;

  if (includePatientDetails) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    [totalCompletedToday, totalNoShowsToday] = await Promise.all([
      prisma.queueEntry.count({
        where: {
          dailyQueueId: queueId,
          status: QueueStatus.COMPLETED,
          completedAt: { gte: today },
        },
      }),
      prisma.queueEntry.count({
        where: {
          dailyQueueId: queueId,
          status: QueueStatus.NO_SHOW,
          noShowAt: { gte: today },
        },
      }),
    ]);
    waitingBreakdown = {
      ONLINE: waitingEntries.filter((e) => e.source === QueueSource.ONLINE)
        .length,
      WALK_IN: waitingEntries.filter((e) => e.source === QueueSource.WALK_IN)
        .length,
      STAFF_GENERATED: waitingEntries.filter(
        (e) => e.source === QueueSource.STAFF_GENERATED,
      ).length,
    };
  }

  const completedTickets = await prisma.queueEntry.findMany({
    where: { dailyQueueId: queueId, status: QueueStatus.COMPLETED },
    select: { consultationStartedAt: true, completedAt: true },
  });
  const serviceDurationMinutes = getAverageServiceDurationMinutes(
    completedTickets,
    NO_FALLBACK,
  );
  const averageWaitMinutes =
    serviceDurationMinutes === null || waitingEntries.length === 0
      ? null
      : Math.round(
          waitingEntries.reduce(
            (sum, _entry, index) =>
              sum + estimateQueueWaitMinutes(index, serviceDurationMinutes),
            0,
          ) / waitingEntries.length,
        );

  const serverTime = new Date().toISOString();
  const servingTicket = presentServingTicket(
    validCurrentServing,
    includePatientDetails,
  );

  const response = {
    queue_id: queueId,
    clinic_date: queue.clinicDate.toISOString().split('T')[0],
    is_active: queue.isOpen,
    currently_serving: servingTicket,
    current_serving: servingTicket,
    total_waiting: waitingEntries.length,
    waiting_tickets: waitingEntries.map((entry) =>
      presentWaitingTicket(entry, includePatientDetails, now),
    ),
    avg_wait_time_minutes: averageWaitMinutes,
    average_wait_minutes: averageWaitMinutes,
    server_time: serverTime,
    last_updated: serverTime,
  };

  return includePatientDetails
    ? {
        ...response,
        waiting_breakdown: waitingBreakdown,
        total_completed_today: totalCompletedToday,
        total_no_shows_today: totalNoShowsToday,
        grace_period_ms: GRACE_PERIOD_MS,
        newly_no_show_ticket_numbers: newlyNoShowTickets,
        missed_appointments: await getMissedAppointmentsForQueueFlow(
          prisma,
          queueId,
          now,
        ),
      }
    : response;
}
