import { Injectable, Optional } from '@nestjs/common';
import { AccessRole } from '@prisma/client';
import { AdminNotificationsService } from '../notifications/admin/admin-notifications.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { QueueEventsService } from '../queue/queue-events.service';
import { QueueLifecycleService } from '../queue/queue-lifecycle.service';
import { bookAppointmentFlow } from './booking/appointment-booking.helper';
import {
  archiveAppointmentFlow,
  cancelAppointmentFlow,
} from './cancellation/appointment-cancellation.helper';
import { CreateAppointmentDto } from './dto/create-appointment.dto';
import { RescheduleAppointmentDto } from './dto/reschedule-appointment.dto';
import {
  findAppointmentFlow,
  findAppointmentsFlow,
} from './queries/appointment-queries.helper';
import { rescheduleAppointmentFlow } from './reschedule/appointment-reschedule.helper';

@Injectable()
export class AppointmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: QueueEventsService,
    private readonly queueLifecycle: QueueLifecycleService,
    @Optional() private readonly notifications?: NotificationsService,
    @Optional() private readonly adminNotifications?: AdminNotificationsService,
  ) {}

  async bookAppointment(patientId: number, dto: CreateAppointmentDto) {
    return bookAppointmentFlow(
      {
        prisma: this.prisma,
        events: this.events,
        notifications: this.notifications,
        adminNotifications: this.adminNotifications,
      },
      patientId,
      dto,
    );
  }

  async findPatientAppointments(patientId: number) {
    return this.findAppointments(patientId, AccessRole.PATIENT);
  }

  async findAppointments(userId: number, role: string) {
    return findAppointmentsFlow(this.prisma, userId, role);
  }

  async findAppointment(userId: number, role: string, appointmentId: number) {
    return findAppointmentFlow(this.prisma, userId, role, appointmentId);
  }

  async cancelAppointment(patientId: number, appointmentId: number) {
    return cancelAppointmentFlow(
      {
        prisma: this.prisma,
        events: this.events,
        queueLifecycle: this.queueLifecycle,
        notifications: this.notifications,
      },
      patientId,
      appointmentId,
    );
  }

  async archiveAppointment(patientId: number, appointmentId: number) {
    return archiveAppointmentFlow(this.prisma, patientId, appointmentId);
  }

  async rescheduleAppointment(
    patientId: number,
    appointmentId: number,
    dto: RescheduleAppointmentDto,
  ) {
    return rescheduleAppointmentFlow(
      {
        prisma: this.prisma,
        notifications: this.notifications,
      },
      patientId,
      appointmentId,
      dto,
    );
  }
}
