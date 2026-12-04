import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  AccessRole,
  AppointmentStatus,
  NotificationType,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AdminNotificationsService } from '../notifications/admin/admin-notifications.service';
import { NotificationsService } from '../notifications/notifications.service';
import { NotificationRecipientRole } from '../notifications/notification-events';
import { isSlotPast } from '../common/is-slot-past.util';
import { QueueEventsService } from '../queue/queue-events.service';
import { QueueLifecycleService } from '../queue/queue-lifecycle.service';
import { toUtcDate } from './slot-date.util';

@Injectable()
export class SlotBlockingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    @Optional()
    private readonly adminNotifications?: AdminNotificationsService,
    @Optional()
    private readonly queueLifecycle?: QueueLifecycleService,
    @Optional()
    private readonly events?: QueueEventsService,
  ) {}

  async setSlotBlocked(slotId: number, isBlocked: boolean) {
    const slot = await this.prisma.clinicSlot.findUnique({
      where: { id: slotId },
      include: {
        appointments: {
          where: { status: AppointmentStatus.BOOKED },
          select: { id: true, patientId: true },
        },
      },
    });

    if (!slot) {
      throw new NotFoundException('Slot not found');
    }

    if (isSlotPast(slot.clinicDate, slot.endTime)) {
      throw new BadRequestException('This slot has already ended');
    }

    await this.prisma.clinicSlot.update({
      where: { id: slotId },
      data: { isBookable: !isBlocked },
    });

    if (isBlocked) {
      await this.cancelSlotAppointments(slot.appointments);
    }

    const notified = isBlocked ? await this.notifyAffectedPatients(slot) : 0;

    if (isBlocked && slot.appointments.length > 0 && this.adminNotifications) {
      const dateLabel = slot.clinicDate.toISOString().slice(0, 10);
      await this.adminNotifications.notifyActiveAdmins({
        type: NotificationType.ADMIN_CLINIC_DISRUPTION,
        context: {
          title: 'Clinic slot blocked with bookings',
          summary: `Slot ${slot.startTime} on ${dateLabel} was blocked; ${slot.appointments.length} active appointment(s) cancelled.`,
          appointmentId: slot.appointments[0].id,
        },
      });
    }

    return {
      message: isBlocked
        ? 'Slot blocked successfully'
        : 'Slot reopened successfully',
      slotId,
      affectedAppointments: slot.appointments.length,
      notificationsSent: notified,
    };
  }

  async setDayBlocked(clinicDate: string, isBlocked: boolean) {
    const date = toUtcDate(clinicDate, 'clinicDate');

    const allSlots = await this.prisma.clinicSlot.findMany({
      where: { clinicDate: date },
      include: {
        appointments: {
          where: { status: AppointmentStatus.BOOKED },
          select: { id: true, patientId: true },
        },
      },
    });

    if (allSlots.length === 0) {
      throw new NotFoundException('No slots found for that date');
    }

    const slots = allSlots.filter(
      (slot) => !isSlotPast(slot.clinicDate, slot.endTime),
    );

    if (slots.length === 0) {
      throw new BadRequestException(
        'Every slot on that date has already ended',
      );
    }

    await this.prisma.clinicSlot.updateMany({
      where: { id: { in: slots.map((slot) => slot.id) } },
      data: { isBookable: !isBlocked },
    });

    let notified = 0;
    if (isBlocked) {
      for (const slot of slots) {
        await this.cancelSlotAppointments(slot.appointments);
        notified += await this.notifyAffectedPatients(slot);
      }

      const affectedAppointments = slots.reduce(
        (sum, slot) => sum + slot.appointments.length,
        0,
      );
      if (affectedAppointments > 0 && this.adminNotifications) {
        const firstAffected = slots.find((s) => s.appointments.length > 0)
          ?.appointments[0]?.id;
        await this.adminNotifications.notifyActiveAdmins({
          type: NotificationType.ADMIN_CLINIC_DISRUPTION,
          context: {
            title: 'Clinic day blocked with bookings',
            summary: `${slots.length} slot(s) on ${clinicDate} were blocked; ${affectedAppointments} active appointment(s) cancelled.`,
            ...(firstAffected !== undefined
              ? { appointmentId: firstAffected }
              : {}),
          },
        });
      }
    }

    return {
      message: isBlocked
        ? 'All upcoming slots for the day blocked successfully'
        : 'All upcoming slots for the day reopened successfully',
      clinicDate,
      slotsAffected: slots.length,
      pastSlotsSkipped: allSlots.length - slots.length,
      notificationsSent: notified,
    };
  }

  // Cancels active booked appointments (and linked queue entries) without rescheduling.
  private async cancelSlotAppointments(
    appointments: { id: number; patientId: number }[],
  ): Promise<void> {
    if (appointments.length === 0) {
      return;
    }

    const cancelledAt = new Date();
    if (this.queueLifecycle) {
      for (const appointment of appointments) {
        const cancelledEntries = await this.queueLifecycle.cancelAppointment(
          appointment.id,
          cancelledAt,
        );
        for (const entry of cancelledEntries) {
          this.events?.emit(entry.dailyQueueId, 'queue:updated', {
            queueId: entry.dailyQueueId,
            queueEntryId: entry.id,
            ticketNumber: entry.ticketNumber,
            status: entry.status,
            cancelledAt: cancelledAt.toISOString(),
          });
        }
      }
      return;
    }

    if (this.prisma.appointment?.updateMany) {
      await this.prisma.appointment.updateMany({
        where: {
          id: { in: appointments.map((appt) => appt.id) },
          status: AppointmentStatus.BOOKED,
        },
        data: { status: AppointmentStatus.CANCELLED },
      });
    }
  }

  // Sends one cancellation notification per booked appointment in the slot.
  private async notifyAffectedPatients(slot: {
    id: number;
    clinicDate: Date;
    startTime: string;
    appointments: { id: number; patientId: number }[];
  }): Promise<number> {
    if (slot.appointments.length === 0) {
      return 0;
    }

    const appointmentDate = slot.clinicDate.toISOString().slice(0, 10);
    let staffIds: number[] = [];
    try {
      if (this.prisma.user?.findMany) {
        const staffUsers = await this.prisma.user.findMany({
          where: { role: AccessRole.STAFF, isActive: true },
          select: { id: true },
        });
        staffIds = staffUsers?.map((user) => user.id) ?? [];
      }
    } catch {
      staffIds = [];
    }

    let sent = 0;

    for (const appointment of slot.appointments) {
      try {
        sent += await this.notifications.createForRecipients(
          {
            type: NotificationType.BOOKING_CANCELLATION,
            context: {
              appointmentId: appointment.id,
              appointmentDate,
              appointmentTime: slot.startTime,
              cancelledByClinic: true,
            },
          },
          {
            [NotificationRecipientRole.PATIENT]: [appointment.patientId],
            [NotificationRecipientRole.STAFF]: staffIds,
          },
        );
      } catch {
        // Notifications are non-blocking
      }
    }

    return sent;
  }
}
