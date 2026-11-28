import { createHash } from 'crypto';
import { Injectable, NotFoundException, Optional } from '@nestjs/common';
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

@Injectable()
export class QueueReadService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: QueueEventsService,
    private readonly lifecycle: QueueLifecycleService,
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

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
    );
  }

  async getQueuePositionAndWait(
    queueId: number,
    _queue: { fallbackServiceMinutes: number },
    entryId: number,
  ) {
    return getQueuePositionAndWaitFlow(this.prisma, queueId, entryId);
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
