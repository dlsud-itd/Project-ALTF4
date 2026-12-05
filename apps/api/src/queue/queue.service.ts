import { Injectable, Optional } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import {
  findClinicClosedReason,
  findWalkInClosedReason,
} from '../common/clinic-hours';
import { CallNextDto } from './dto/call-next.dto';
import { UpdateEntryStatusDto } from './dto/update-entry-status.dto';
import { WalkInDto } from './dto/walk-in.dto';
import { QueueEventsService } from './queue-events.service';
import { QueueReadService } from './queue-read.service';
import { QueueLifecycleService } from './queue-lifecycle.service';
import { QueueWalkInService } from './walk-in/queue-walk-in.service';
import {
  assertTodayWalkInCode,
  getTodayWalkInCode,
} from './walk-in/walk-in-code.util';
import { QueueCallService } from './call/queue-call.service';
import { QueueStatusUpdateService } from './status/queue-status-update.service';
import {
  callMissedAppointmentNowFlow,
  carryOverAppointmentFlow,
  closeQueueAndMoveUnservedFlow,
  moveAppointmentToNeedsRescheduleFlow,
} from './missed/missed-appointments.helper';
import { reopenQueueFlow } from './reopen/reopen-queue.helper';
import { moveEntryFlow } from './reorder/move-entry.helper';
import { MoveDirection } from './dto/move-entry.dto';

@Injectable()
export class QueueService {
  private readonly walkIn: QueueWalkInService;
  private readonly call: QueueCallService;
  private readonly statusUpdate: QueueStatusUpdateService;

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: QueueEventsService,
    private readonly queueRead: QueueReadService,
    private readonly lifecycle: QueueLifecycleService,
    @Optional() private readonly notifications?: NotificationsService,
  ) {
    this.walkIn = new QueueWalkInService(prisma, queueRead, events);
    this.call = new QueueCallService(prisma, events, queueRead, lifecycle);
    this.statusUpdate = new QueueStatusUpdateService(prisma, events, queueRead, lifecycle);
  }

  getQueueEvents(queueId: number) {
    return this.events.getQueueEvents(queueId);
  }

  async joinOnline(queueId: number, dto: WalkInDto) {
    return this.walkIn.joinOnline(queueId, dto, this.notifications);
  }

  async joinWalkIn(queueId: number, dto: WalkInDto) {
    return this.walkIn.joinWalkIn(queueId, dto, this.notifications);
  }

  getWalkInQr() {
    return getTodayWalkInCode();
  }

  async getSelfWalkInInfo(code: string) {
    const { clinic_date } = assertTodayWalkInCode(code);
    const closure = await findWalkInClosedReason(this.prisma);
    return { clinic_date, closed_reason: closure?.message ?? null };
  }

  async joinSelfWalkIn(code: string, dto: WalkInDto) {
    assertTodayWalkInCode(code);
    const queue = await this.queueRead.getOrCreateTodayQueue();
    return this.walkIn.joinSelfWalkIn(queue.id, dto, this.notifications);
  }

  async joinStaffGenerated(queueId: number, dto: WalkInDto) {
    return this.walkIn.joinStaffGenerated(queueId, dto, this.notifications);
  }

  async getTodayQueue() {
    return this.queueRead.getOrCreateTodayQueue();
  }

  async getQueueStatus(queueId: number) {
    return this.queueRead.getQueueStatus(queueId);
  }

  async getStaffQueueStatus(queueId: number) {
    const status = await this.queueRead.getQueueStatus(queueId, true);
    return {
      ...status,
      call_next_closed_reason: await findClinicClosedReason(this.prisma),
    };
  }

  async callNext(queueId: number, dto: CallNextDto) {
    return this.call.callNext(queueId, dto, this.notifications);
  }

  async recallCurrent(queueId: number) {
    return this.call.recallCurrent(queueId, this.notifications);
  }

  async updateEntryStatus(queueId: number, entryId: number, dto: UpdateEntryStatusDto) {
    return this.statusUpdate.updateEntryStatus(queueId, entryId, dto, this.notifications);
  }

  async getTrackingStatus(trackingToken: string) {
    return this.queueRead.getTrackingStatus(trackingToken);
  }

  async getMyQueueEntry(queueId: number, patientId: number) {
    return this.queueRead.getMyQueueEntry(queueId, patientId);
  }

  async closeQueue(queueId: number) {
    return closeQueueAndMoveUnservedFlow(
      {
        prisma: this.prisma,
        events: this.events,
        notifications: this.notifications,
      },
      queueId,
    );
  }

  async reopenQueue(queueId: number) {
    return reopenQueueFlow({ prisma: this.prisma, events: this.events }, queueId);
  }

  async moveEntry(
    queueId: number,
    entryId: number,
    direction: MoveDirection,
    actorId: number,
  ) {
    return moveEntryFlow(
      {
        prisma: this.prisma,
        events: this.events,
        getOrderedWaitingEntries: (id) => this.queueRead.getOrderedWaitingEntries(id),
      },
      queueId,
      entryId,
      direction,
      actorId,
    );
  }

  async callMissedAppointmentNow(
    queueId: number,
    appointmentId: number,
    dto: CallNextDto,
  ) {
    return callMissedAppointmentNowFlow(
      {
        prisma: this.prisma,
        events: this.events,
        notifications: this.notifications,
      },
      queueId,
      appointmentId,
      dto,
    );
  }

  async carryOverMissedAppointment(appointmentId: number) {
    return carryOverAppointmentFlow(
      {
        prisma: this.prisma,
        events: this.events,
        notifications: this.notifications,
      },
      appointmentId,
    );
  }

  async sendRescheduleOfferForMissed(appointmentId: number) {
    return moveAppointmentToNeedsRescheduleFlow(
      {
        prisma: this.prisma,
        events: this.events,
        notifications: this.notifications,
      },
      appointmentId,
    );
  }
}
