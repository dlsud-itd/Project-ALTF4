import { createHash } from 'crypto';
import {
  Injectable,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { Prisma, PrismaClient, QueueStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { DEFAULT_SERVICE_DURATION_MINUTES } from '../common/clinic.constants';
import { QueueEventsService } from './queue-events.service';
import { QueueLifecycleService } from './queue-lifecycle.service';
import {
  expireCalledEntriesFlow,
  getOrderedWaitingEntriesFlow,
  getQueuePositionAndWaitFlow,
  sweepOverdueEntriesFlow,
  cancelEndedWalkInsFlow,
  toLocalDateStr,
} from './read/queue-position.helper';
import {
  GRACE_PERIOD_MS,
  getQueueStatusFlow,
} from './read/queue-status.helper';
import {
  getMyQueueEntryFlow,
  getTrackingStatusFlow,
} from './read/queue-tracking.helper';

export { GRACE_PERIOD_MS };

const OVERDUE_SWEEP_INTERVAL_MS = 30_000;

@Injectable()
export class QueueReadService implements OnModuleInit, OnModuleDestroy {
  private expirySweepTimer: ReturnType<typeof setInterval> | null = null;
  private isSweepingOverdue = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: QueueEventsService,
    private readonly lifecycle: QueueLifecycleService,
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

  onModuleInit(): void {
    this.expirySweepTimer = setInterval(() => {
      void this.sweepOverdueEntries();
      void this.cancelEndedWalkIns().catch(() => undefined);
    }, OVERDUE_SWEEP_INTERVAL_MS);
    this.expirySweepTimer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.expirySweepTimer !== null) {
      clearInterval(this.expirySweepTimer);
      this.expirySweepTimer = null;
    }
  }

  async getQueueOrThrow(queueId: number) {
    const queue = await this.prisma.dailyQueue.findUnique({
      where: { id: queueId },
    });
    if (!queue) {
      throw new NotFoundException({
        code: 'QUEUE_NOT_FOUND',
        message: 'The target queue session was not found.',
      });
    }
    return queue;
  }

  async getOrCreateTodayQueue() {
    const todayDate = new Date(`${toLocalDateStr(new Date())}T00:00:00.000Z`);
    let queue = await this.prisma.dailyQueue.findUnique({
      where: { clinicDate: todayDate },
    });
    if (!queue) {
      queue = await this.prisma.dailyQueue.create({
        data: {
          clinicDate: todayDate,
          isOpen: true,
          nextNumber: 1,
          fallbackServiceMinutes: DEFAULT_SERVICE_DURATION_MINUTES,
        },
      });
    }
    return {
      id: queue.id,
      clinic_date: queue.clinicDate.toISOString().split('T')[0],
      is_open: queue.isOpen,
      fallback_service_minutes: queue.fallbackServiceMinutes,
    };
  }

  hashTrackingToken(rawToken: string): string {
    return createHash('sha256').update(rawToken).digest('hex');
  }

  async getOrderedWaitingEntries(queueId: number, queueClinicDate?: Date) {
    return getOrderedWaitingEntriesFlow(this.prisma, queueId, queueClinicDate);
  }

  async expireCalledEntries(queueId: number, now = new Date()): Promise<string[]> {
    return expireCalledEntriesFlow(
      {
        prisma: this.prisma,
        events: this.events,
        lifecycle: this.lifecycle,
        notifications: this.notifications,
      },
      queueId,
      now,
      GRACE_PERIOD_MS,
    );
  }

  cancelEndedWalkIns(now = new Date()): Promise<number> {
    return cancelEndedWalkInsFlow({ prisma: this.prisma, events: this.events }, now);
  }

  async sweepOverdueEntries(
    now = new Date(),
  ): Promise<{ expiredCalledCount: number; expiredBookingCount: number }> {
    if (this.isSweepingOverdue) {
      return { expiredCalledCount: 0, expiredBookingCount: 0 };
    }
    this.isSweepingOverdue = true;
    try {
      return await sweepOverdueEntriesFlow(
        {
          prisma: this.prisma,
          events: this.events,
          lifecycle: this.lifecycle,
          notifications: this.notifications,
        },
        now,
        GRACE_PERIOD_MS,
      );
    } catch {
      return { expiredCalledCount: 0, expiredBookingCount: 0 };
    } finally {
      this.isSweepingOverdue = false;
    }
  }

  async getQueuePositionAndWait(
    queueId: number,
    queue: { fallbackServiceMinutes: number },
    entryId: number,
  ) {
    return getQueuePositionAndWaitFlow(
      this.prisma,
      queueId,
      entryId,
      queue.fallbackServiceMinutes,
    );
  }

  async recordStatusHistory(
    tx: Prisma.TransactionClient | PrismaClient,
    entryId: number,
    status: QueueStatus,
  ) {
    await tx.queueStatusHistory.create({
      data: { queueEntryId: entryId, status },
    });
  }

  async getQueueStatus(queueId: number, includePatientDetails = false) {
    return getQueueStatusFlow(
      {
        prisma: this.prisma,
        getQueueOrThrow: (id) => this.getQueueOrThrow(id),
        expireCalledEntries: (id) => this.expireCalledEntries(id),
        getOrderedWaitingEntries: (id, d) => this.getOrderedWaitingEntries(id, d),
      },
      queueId,
      includePatientDetails,
    );
  }

  async getTrackingStatus(trackingToken: string) {
    return getTrackingStatusFlow(this.trackingDeps(), trackingToken);
  }

  async getMyQueueEntry(queueId: number, patientId: number) {
    return getMyQueueEntryFlow(this.trackingDeps(), queueId, patientId);
  }

  private trackingDeps() {
    return {
      prisma: this.prisma,
      hashTrackingToken: (t: string) => this.hashTrackingToken(t),
      getQueueOrThrow: (id: number) => this.getQueueOrThrow(id),
      expireCalledEntries: (id: number) => this.expireCalledEntries(id),
      getQueuePositionAndWait: (
        qId: number,
        q: { fallbackServiceMinutes: number },
        eId: number,
      ) => this.getQueuePositionAndWait(qId, q, eId),
    };
  }
}
