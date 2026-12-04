import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AppointmentStatus, Prisma, QueueStatus } from '@prisma/client';
import { APPOINTMENT_STATUS_TRANSITIONS } from '../appointments/appointment-status';
import { PrismaService } from '../prisma/prisma.service';
import { QUEUE_STATUS_TRANSITIONS } from './queue-status';
import {
  buildInvalidAppointmentTransition,
  buildInvalidQueueTransition,
} from './lifecycle/queue-transition-errors';
import {
  isQueueBookingExpired,
  QueueAppointmentReference,
} from './read/queue-position.helper';

const ACTIVE_SERVING_TARGET_STATUSES: readonly QueueStatus[] = [
  QueueStatus.CALLED,
  QueueStatus.IN_CONSULTATION,
  QueueStatus.COMPLETED,
];

const APPOINTMENT_STATUS_BY_QUEUE_STATUS: Partial<Record<QueueStatus, AppointmentStatus>> = {
  [QueueStatus.COMPLETED]: AppointmentStatus.COMPLETED,
  [QueueStatus.NO_SHOW]: AppointmentStatus.NO_SHOW,
  [QueueStatus.CANCELLED]: AppointmentStatus.CANCELLED,
};

type TransitionEntryOptions = {
  queueId: number;
  entryId: number;
  requestedStatus: QueueStatus;
  now: Date;
  notes?: string;
  ignoreConcurrentChange?: boolean;
  synchronizeAppointment?: boolean;
};

type CancelledQueueEntry = {
  id: number;
  dailyQueueId: number;
  ticketNumber: string;
  status: QueueStatus;
};

@Injectable()
export class QueueLifecycleService {
  constructor(private readonly prisma: PrismaService) {}

  async transitionEntry(
    tx: Prisma.TransactionClient,
    options: TransitionEntryOptions,
  ) {
    const entry = await tx.queueEntry.findFirst({
      where: { id: options.entryId, dailyQueueId: options.queueId },
      select: { id: true, status: true, notes: true, appointmentId: true },
    });

    if (!entry) {
      if (options.ignoreConcurrentChange) return null;
      throw new NotFoundException({ code: 'ENTRY_NOT_FOUND', message: 'Queue entry not found.' });
    }

    if (!QUEUE_STATUS_TRANSITIONS[entry.status].includes(options.requestedStatus)) {
      throw buildInvalidQueueTransition(entry.status, options.requestedStatus);
    }

    const shouldValidateBookingBeforeWrite =
      Boolean(entry.appointmentId) &&
      ACTIVE_SERVING_TARGET_STATUSES.includes(options.requestedStatus);

    const preloadedAppointment =
      shouldValidateBookingBeforeWrite && entry.appointmentId
        ? await this.loadAndValidateActiveBooking(
            tx,
            entry.appointmentId,
            options.requestedStatus,
            options.now,
          )
        : undefined;

    const updateData = this.buildUpdateData(options, entry.notes);

    const changed = await tx.queueEntry.updateMany({
      where: { id: entry.id, dailyQueueId: options.queueId, status: entry.status },
      data: updateData,
    });

    if (changed.count !== 1) {
      if (options.ignoreConcurrentChange) return null;
      const latest = await tx.queueEntry.findFirst({
        where: { id: options.entryId, dailyQueueId: options.queueId },
        select: { status: true },
      });
      if (!latest) {
        throw new NotFoundException({ code: 'ENTRY_NOT_FOUND', message: 'Queue entry not found.' });
      }
      throw buildInvalidQueueTransition(latest.status, options.requestedStatus);
    }

    if (options.synchronizeAppointment !== false && entry.appointmentId) {
      await this.syncAppointmentStatus(
        tx,
        entry.appointmentId,
        options.requestedStatus,
        preloadedAppointment,
        options.now,
      );
    }

    const updated = await tx.queueEntry.findUnique({
      where: { id: entry.id },
      select: {
        id: true, patientId: true, phoneNumber: true, email: true, firstName: true, ticketNumber: true, status: true,
        updatedAt: true, notes: true, calledAt: true, graceExpiresAt: true,
        consultationStartedAt: true, completedAt: true, noShowAt: true, cancelledAt: true,
      },
    });
    if (!updated) {
      throw new NotFoundException({ code: 'ENTRY_NOT_FOUND', message: 'Queue entry not found.' });
    }

    await tx.queueStatusHistory.create({
      data: { queueEntryId: updated.id, status: options.requestedStatus },
    });
    return updated;
  }

  async cancelAppointment(appointmentId: number, now = new Date()): Promise<CancelledQueueEntry[]> {
    return this.prisma.$transaction(async (tx) => {
      const appointment = await tx.appointment.findUnique({
        where: { id: appointmentId },
        select: { id: true, status: true },
      });
      if (!appointment) throw new NotFoundException('Appointment not found');

      if (!APPOINTMENT_STATUS_TRANSITIONS[appointment.status].includes(AppointmentStatus.CANCELLED)) {
        throw buildInvalidAppointmentTransition(appointment.status, AppointmentStatus.CANCELLED);
      }

      const cancelled = await tx.appointment.updateMany({
        where: { id: appointmentId, status: appointment.status },
        data: { status: AppointmentStatus.CANCELLED },
      });
      if (cancelled.count !== 1) {
        throw buildInvalidAppointmentTransition(appointment.status, AppointmentStatus.CANCELLED);
      }

      const activeEntries = await tx.queueEntry.findMany({
        where: {
          appointmentId,
          status: { in: [QueueStatus.WAITING, QueueStatus.CALLED, QueueStatus.IN_CONSULTATION] },
        },
        select: { id: true, dailyQueueId: true, ticketNumber: true, status: true },
      });

      const cancelledEntries: CancelledQueueEntry[] = [];
      for (const entry of activeEntries) {
        const updated = await this.transitionEntry(tx, {
          queueId: entry.dailyQueueId, entryId: entry.id,
          requestedStatus: QueueStatus.CANCELLED, now,
          ignoreConcurrentChange: true, synchronizeAppointment: false,
        });
        if (updated) {
          cancelledEntries.push({
            id: updated.id, dailyQueueId: entry.dailyQueueId,
            ticketNumber: entry.ticketNumber, status: updated.status,
          });
        }
      }
      return cancelledEntries;
    });
  }

  private buildUpdateData(
    options: TransitionEntryOptions,
    existingNotes?: string | null,
  ): Prisma.QueueEntryUpdateManyMutationInput {
    const cleanedNotes = options.notes?.replace(/<[^>]*>/g, '').trim();
    const appendedNotes = cleanedNotes
      ? `${existingNotes?.trim() ? `${existingNotes.trim()}\n` : ''}[${options.now.toISOString()}] ${cleanedNotes}`
      : undefined;

    return {
      status: options.requestedStatus,
      ...(options.requestedStatus === QueueStatus.IN_CONSULTATION
        ? { consultationStartedAt: options.now, graceExpiresAt: null } : {}),
      ...(options.requestedStatus === QueueStatus.COMPLETED ? { completedAt: options.now } : {}),
      ...(options.requestedStatus === QueueStatus.NO_SHOW
        ? { noShowAt: options.now, graceExpiresAt: null } : {}),
      ...(options.requestedStatus === QueueStatus.CANCELLED
        ? { cancelledAt: options.now, graceExpiresAt: null } : {}),
      ...(appendedNotes ? { notes: appendedNotes } : {}),
    };
  }

  private async loadAndValidateActiveBooking(
    tx: Prisma.TransactionClient,
    appointmentId: number,
    requestedQueueStatus: QueueStatus,
    now: Date,
  ): Promise<{ status: AppointmentStatus }> {
    const appointment = await tx.appointment.findUnique({
      where: { id: appointmentId },
      select: {
        status: true,
        slot: {
          select: {
            clinicDate: true,
            endTime: true,
          },
        },
      },
    });

    if (!appointment) {
      throw new NotFoundException({
        code: 'APPOINTMENT_NOT_FOUND',
        message: 'The queue entry appointment was not found.',
      });
    }
    if (appointment.status !== AppointmentStatus.BOOKED) {
      const targetAppointmentStatus =
        APPOINTMENT_STATUS_BY_QUEUE_STATUS[requestedQueueStatus] ??
        AppointmentStatus.COMPLETED;
      throw buildInvalidAppointmentTransition(
        appointment.status,
        targetAppointmentStatus,
      );
    }
    if (isQueueBookingExpired(appointment as QueueAppointmentReference, now)) {
      throw new ConflictException({
        code: 'BOOKING_EXPIRED',
        message: 'This booking has expired and can no longer be called or completed.',
      });
    }
    return { status: appointment.status };
  }

  private async syncAppointmentStatus(
    tx: Prisma.TransactionClient,
    appointmentId: number,
    requestedQueueStatus: QueueStatus,
    preloadedAppointment?: { status: AppointmentStatus },
    now: Date = new Date(),
  ): Promise<void> {
    const appointmentStatus = APPOINTMENT_STATUS_BY_QUEUE_STATUS[requestedQueueStatus];
    if (!appointmentStatus) return;

    const appointment =
      preloadedAppointment ??
      (await tx.appointment.findUnique({
        where: { id: appointmentId },
        select: {
          status: true,
          slot: { select: { clinicDate: true, endTime: true } },
        },
      }));
    if (!appointment) {
      throw new NotFoundException({ code: 'APPOINTMENT_NOT_FOUND', message: 'The queue entry appointment was not found.' });
    }
    if (
      appointmentStatus === AppointmentStatus.COMPLETED &&
      'slot' in appointment &&
      appointment.slot &&
      isQueueBookingExpired(appointment as QueueAppointmentReference, now)
    ) {
      throw new ConflictException({
        code: 'BOOKING_EXPIRED',
        message: 'This booking has expired and can no longer be called or completed.',
      });
    }
    if (!APPOINTMENT_STATUS_TRANSITIONS[appointment.status].includes(appointmentStatus)) {
      throw buildInvalidAppointmentTransition(appointment.status, appointmentStatus);
    }
    const appointmentChanged = await tx.appointment.updateMany({
      where: { id: appointmentId, status: appointment.status },
      data: { status: appointmentStatus },
    });
    if (appointmentChanged.count !== 1) {
      throw buildInvalidAppointmentTransition(appointment.status, appointmentStatus);
    }
  }
}
