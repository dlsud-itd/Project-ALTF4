import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { AccessRole, NotificationType, QueueStatus } from '@prisma/client';
import * as argon2 from 'argon2';
import {
  ACTIVE_APPOINTMENT_STATUSES,
  ACTIVE_QUEUE_STATUSES,
  DLSUD_EMAIL_REGEX,
} from '../common/clinic.constants';
import { getManilaCalendarDate } from '../common/is-slot-past.util';
import { isActiveAppointment } from '../appointments/shared/appointment.helpers';
import { AdminNotificationsService } from '../notifications/admin/admin-notifications.service';
import { EmailChannelService } from '../notifications/channels/email-channel.service';
import { generateTemporaryPassword } from '../common/temporary-password.util';
import { PrismaService } from '../prisma/prisma.service';
import { AdminCreateUserDto } from './dto/create-user.dto';
import { AdminUpdateUserDto } from './dto/update-user.dto';
import { successResponse } from '../common/api-response';
import {
  getPhPhoneLookupVariants,
  normalizePhMobile,
} from '../common/phone-number.util';

@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional()
    private readonly adminNotifications?: AdminNotificationsService,
    @Optional()
    private readonly emailChannel?: EmailChannelService,
  ) {}

  async getUsers() {
    const now = new Date();
    const todayUtc = new Date(`${getManilaCalendarDate(now)}T00:00:00.000Z`);

    const [users, activeAppointments, activeQueueEntries] = await Promise.all([
      this.prisma.user.findMany({
        select: {
          id: true,
          fullName: true,
          email: true,
          phoneNumber: true,
          role: true,
          affiliation: true,
          isActive: true,
          createdAt: true,
          updatedAt: true,
          _count: {
            select: {
              appointments: true,
              queueEntries: true,
            },
          },
        },
        orderBy: { id: 'desc' },
      }),
      this.prisma.appointment?.findMany
        ? this.prisma.appointment.findMany({
            where: { status: { in: [...ACTIVE_APPOINTMENT_STATUSES] } },
            select: {
              patientId: true,
              status: true,
              slot: { select: { clinicDate: true, endTime: true } },
            },
          })
        : Promise.resolve([]),
      this.prisma.queueEntry?.findMany
        ? this.prisma.queueEntry.findMany({
            where: {
              patientId: { not: null },
              status: { in: [...ACTIVE_QUEUE_STATUSES] },
              dailyQueue: { clinicDate: { gte: todayUtc } },
            },
            select: { patientId: true },
          })
        : Promise.resolve([]),
    ]);

    const activeCountByUser = new Map<number, number>();
    for (const appt of activeAppointments ?? []) {
      if (isActiveAppointment(appt, now)) {
        activeCountByUser.set(
          appt.patientId,
          (activeCountByUser.get(appt.patientId) ?? 0) + 1,
        );
      }
    }
    for (const entry of activeQueueEntries ?? []) {
      if (entry.patientId !== null) {
        activeCountByUser.set(
          entry.patientId,
          (activeCountByUser.get(entry.patientId) ?? 0) + 1,
        );
      }
    }

    return {
      users: users.map((u) => ({
        id: u.id,
        fullName: u.fullName,
        email: u.email,
        phoneNumber: u.phoneNumber,
        role: u.role,
        affiliation: u.affiliation,
        isActive: u.isActive,
        createdAt: u.createdAt,
        updatedAt: u.updatedAt,
        appointmentCount: u._count.appointments,
        queueCount: u._count.queueEntries,
        activeBookingCount: activeCountByUser.get(u.id) ?? 0,
      })),
    };
  }

  async createUser(adminId: number, dto: AdminCreateUserDto) {
    const normalizedEmail = dto.email.trim().toLowerCase();
    if (!DLSUD_EMAIL_REGEX.test(normalizedEmail)) {
      throw new BadRequestException('Email must be a @dlsud.edu.ph address');
    }

    const existing = await this.prisma.user.findUnique({
      where: { email: normalizedEmail },
    });

    if (existing) {
      throw new ConflictException('Email is already registered');
    }

    const phoneVariants = getPhPhoneLookupVariants(dto.phoneNumber);
    if (phoneVariants.length > 0 && this.prisma.user.findFirst) {
      const phoneConflict = await this.prisma.user.findFirst({
        where: { phoneNumber: { in: phoneVariants } },
        select: { id: true },
      });
      if (phoneConflict) {
        throw new ConflictException('Phone number is already registered');
      }
    }

    const password = dto.password ?? generateTemporaryPassword();
    const passwordHash = await argon2.hash(password);

    const user = await this.prisma.user.create({
      data: {
        fullName: dto.fullName,
        email: normalizedEmail,
        phoneNumber: dto.phoneNumber,
        passwordHash,
        role: dto.role,
        affiliation: dto.affiliation,
        isActive: true,
      },
      select: {
        id: true,
        fullName: true,
        email: true,
        phoneNumber: true,
        role: true,
        affiliation: true,
        isActive: true,
        createdAt: true,
      },
    });

    try {
      await this.prisma.auditLog.create({
        data: {
          actorId: adminId,
          action: 'ADMIN_USER_CREATED',
          entityTable: 'app_user',
          entityId: user.id,
          description: `Admin created user ${user.fullName} (${user.email}) with role ${user.role}`,
          newValues: {
            fullName: user.fullName,
            email: user.email,
            role: user.role,
            affiliation: user.affiliation,
          },
        },
      });
    } catch {
      // Non-blocking audit log
    }

    await this.notifyAdminAccountEvent(
      'New user account created',
      `${user.fullName} (${user.email}) was created with role ${user.role}.`,
    );

    // Only a generated password is emailed; it is never logged or returned.
    const emailSent = dto.password
      ? undefined
      : await this.emailPassword(
          user,
          password,
          'Your ClinicQueue account',
          'An account was created for you.',
        );

    return successResponse('User created successfully', { user, emailSent });
  }

  private async emailPassword(
    user: { email: string; fullName: string },
    password: string,
    title: string,
    reason: string,
  ): Promise<boolean> {
    if (!this.emailChannel) {
      return false;
    }
    return this.emailChannel.send({
      to: user.email,
      recipientName: user.fullName,
      type: NotificationType.GENERAL,
      title,
      message: `${reason} Use the details below to sign in.`,
      credentials: { email: user.email, password },
    });
  }

  async updateUser(
    adminId: number,
    targetUserId: number,
    dto: AdminUpdateUserDto,
  ) {
    const existing = await this.prisma.user.findUnique({
      where: { id: targetUserId },
    });

    if (!existing) {
      throw new NotFoundException('User not found');
    }

    // Safety constraint: Prevent admin from deactivating or demoting themselves
    if (adminId === targetUserId) {
      if (dto.isActive === false) {
        throw new BadRequestException(
          'Cannot deactivate your own administrator account',
        );
      }
      if (dto.role && dto.role !== AccessRole.ADMIN) {
        throw new BadRequestException(
          'Cannot remove admin role from your own account',
        );
      }
    }

    if (dto.isActive === false && existing.isActive) {
      await this.assertCanDeactivateUser(existing);
    }

    if (dto.email && dto.email !== existing.email) {
      const emailConflict = await this.prisma.user.findUnique({
        where: { email: dto.email },
      });
      if (emailConflict) {
        throw new ConflictException(
          'Email is already registered to another user',
        );
      }
    }

    if (
      dto.phoneNumber &&
      normalizePhMobile(dto.phoneNumber) !==
        normalizePhMobile(existing.phoneNumber) &&
      this.prisma.user.findFirst
    ) {
      const phoneConflict = await this.prisma.user.findFirst({
        where: {
          id: { not: targetUserId },
          phoneNumber: { in: getPhPhoneLookupVariants(dto.phoneNumber) },
        },
        select: { id: true },
      });
      if (phoneConflict) {
        throw new ConflictException(
          'Phone number is already registered to another user',
        );
      }
    }

    const dataToUpdate: Record<string, unknown> = {};
    if (dto.fullName !== undefined) dataToUpdate['fullName'] = dto.fullName;
    if (dto.email !== undefined) dataToUpdate['email'] = dto.email;
    if (dto.phoneNumber !== undefined)
      dataToUpdate['phoneNumber'] = dto.phoneNumber;
    if (dto.role !== undefined) dataToUpdate['role'] = dto.role;
    if (dto.affiliation !== undefined)
      dataToUpdate['affiliation'] = dto.affiliation;
    if (dto.isActive !== undefined) dataToUpdate['isActive'] = dto.isActive;

    if (dto.password) {
      dataToUpdate['passwordHash'] = await argon2.hash(dto.password);
    }

    const updated = await this.prisma.user.update({
      where: { id: targetUserId },
      data: dataToUpdate,
      select: {
        id: true,
        fullName: true,
        email: true,
        phoneNumber: true,
        role: true,
        affiliation: true,
        isActive: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    try {
      await this.prisma.auditLog.create({
        data: {
          actorId: adminId,
          action: 'ADMIN_USER_UPDATED',
          entityTable: 'app_user',
          entityId: targetUserId,
          description: `Admin updated user ${updated.fullName} (ID: ${targetUserId})`,
          oldValues: {
            fullName: existing.fullName,
            email: existing.email,
            role: existing.role,
            affiliation: existing.affiliation,
            isActive: existing.isActive,
          },
          newValues: {
            fullName: updated.fullName,
            email: updated.email,
            role: updated.role,
            affiliation: updated.affiliation,
            isActive: updated.isActive,
          },
        },
      });
    } catch {
      // Non-blocking audit log
    }

    if (dto.role !== undefined && dto.role !== existing.role) {
      await this.notifyAdminAccountEvent(
        'User role updated',
        `${updated.fullName} (${updated.email}) role changed from ${existing.role} to ${updated.role}.`,
      );
    }
    if (dto.isActive !== undefined && dto.isActive !== existing.isActive) {
      await this.notifyAdminAccountEvent(
        updated.isActive
          ? 'User account reactivated'
          : 'User account suspended',
        `${updated.fullName} (${updated.email}) was ${updated.isActive ? 'reactivated' : 'suspended'}.`,
      );
    }

    // A password set here is emailed to the user, at their current address.
    const emailSent = dto.password
      ? await this.emailPassword(
          updated,
          dto.password,
          'Your ClinicQueue password was changed',
          'An administrator set a new password for your account.',
        )
      : undefined;

    return successResponse('User updated successfully', { emailSent, user: updated });
  }

  async deleteUser(adminId: number, targetUserId: number) {
    if (adminId === targetUserId) {
      throw new BadRequestException(
        'Cannot deactivate your own administrator account',
      );
    }

    const existing = await this.prisma.user.findUnique({
      where: { id: targetUserId },
    });

    if (!existing) {
      throw new NotFoundException('User not found');
    }

    if (existing.isActive) {
      await this.assertCanDeactivateUser(existing);
    }

    const deactivated = await this.prisma.user.update({
      where: { id: targetUserId },
      data: { isActive: false },
      select: { id: true, fullName: true, email: true, isActive: true },
    });

    try {
      await this.prisma.auditLog.create({
        data: {
          actorId: adminId,
          action: 'ADMIN_USER_DEACTIVATED',
          entityTable: 'app_user',
          entityId: targetUserId,
          description: `Admin deactivated user account for ${existing.fullName}`,
          oldValues: { isActive: existing.isActive },
          newValues: { isActive: false },
        },
      });
    } catch {
      // Non-blocking audit log
    }

    await this.notifyAdminAccountEvent(
      'User account deactivated',
      `${existing.fullName} (${existing.email}) account was deactivated.`,
    );

    return successResponse('User account deactivated successfully', {
      user: deactivated,
    });
  }

  private async assertCanDeactivateUser(targetUser: {
    id: number;
    fullName: string;
    email: string;
  }): Promise<void> {
    const now = new Date();
    const todayUtc = new Date(`${getManilaCalendarDate(now)}T00:00:00.000Z`);

    const [appointments, activeQueueCount] = await Promise.all([
      this.prisma.appointment?.findMany
        ? this.prisma.appointment.findMany({
            where: {
              patientId: targetUser.id,
              status: { in: [...ACTIVE_APPOINTMENT_STATUSES] },
            },
            select: {
              status: true,
              slot: { select: { clinicDate: true, endTime: true } },
            },
          })
        : Promise.resolve([]),
      this.prisma.queueEntry?.count
        ? this.prisma.queueEntry.count({
            where: {
              patientId: targetUser.id,
              status: { in: [...ACTIVE_QUEUE_STATUSES] },
              dailyQueue: { clinicDate: { gte: todayUtc } },
            },
          })
        : Promise.resolve(0),
    ]);

    const activeAppointmentCount = (appointments ?? []).filter((appt) =>
      isActiveAppointment(appt, now),
    ).length;
    const queueCount = activeQueueCount ?? 0;

    if (activeAppointmentCount + queueCount > 0) {
      await this.notifyAdminAccountEvent(
        'Account deactivation blocked',
        `Blocked deactivation of ${targetUser.fullName} (${targetUser.email}): ${activeAppointmentCount} active booking(s) and ${queueCount} active queue visit(s).`,
      );

      throw new ConflictException({
        code: 'USER_HAS_ACTIVE_BOOKINGS',
        message: `Cannot deactivate or suspend account for ${targetUser.fullName} while they have ${activeAppointmentCount} active booking(s) and ${queueCount} active queue visit(s). Complete or cancel them first.`,
      });
    }
  }

  private async notifyAdminAccountEvent(
    title: string,
    summary: string,
  ): Promise<void> {
    if (!this.adminNotifications) {
      return;
    }
    await this.adminNotifications.notifyActiveAdmins({
      type: NotificationType.ADMIN_ACCOUNT_EVENT,
      context: { title, summary },
    });
  }

  async getStats() {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);

    const [
      totalUsers,
      totalPatients,
      totalStaff,
      totalAdmins,
      totalAppointments,
      todayAppointments,
      waitingQueueEntries,
      inConsultationEntries,
      auditLogsCount,
    ] = await Promise.all([
      this.prisma.user.count(),
      this.prisma.user.count({ where: { role: AccessRole.PATIENT } }),
      this.prisma.user.count({ where: { role: AccessRole.STAFF } }),
      this.prisma.user.count({ where: { role: AccessRole.ADMIN } }),
      this.prisma.appointment.count(),
      this.prisma.appointment.count({
        where: {
          slot: {
            clinicDate: {
              gte: today,
              lt: tomorrow,
            },
          },
        },
      }),
      this.prisma.queueEntry.count({
        where: { status: QueueStatus.WAITING },
      }),
      this.prisma.queueEntry.count({
        where: { status: QueueStatus.IN_CONSULTATION },
      }),
      this.prisma.auditLog.count(),
    ]);

    return {
      stats: {
        totalUsers,
        totalPatients,
        totalStaff,
        totalAdmins,
        totalAppointments,
        todayAppointments,
        waitingQueueCount: waitingQueueEntries,
        inConsultationCount: inConsultationEntries,
        totalAuditLogs: auditLogsCount,
      },
    };
  }

  async getAuditLogs() {
    const logs = await this.prisma.auditLog.findMany({
      include: {
        actor: {
          select: {
            id: true,
            fullName: true,
            email: true,
            role: true,
          },
        },
      },
      orderBy: { occurredAt: 'desc' },
      take: 500,
    });

    return {
      auditLogs: logs.map((log) => ({
        id: log.id,
        actorId: log.actorId,
        actor: log.actor
          ? {
              id: log.actor.id,
              fullName: log.actor.fullName,
              email: log.actor.email,
              role: log.actor.role,
            }
          : null,
        action: log.action,
        entityTable: log.entityTable,
        entityId: log.entityId,
        description: log.description,
        oldValues: log.oldValues,
        newValues: log.newValues,
        occurredAt: log.occurredAt,
      })),
    };
  }

  async getAppointments() {
    const appointments = await this.prisma.appointment.findMany({
      select: {
        id: true,
        bookingId: true,
        status: true,
        createdAt: true,
        patient: {
          select: {
            id: true,
            fullName: true,
            email: true,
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
          take: 1,
          orderBy: { queueNumber: 'desc' },
          select: {
            ticketNumber: true,
            status: true,
            reasonForVisit: true,
          },
        },
      },
      orderBy: [
        { slot: { clinicDate: 'desc' } },
        { slot: { startTime: 'desc' } },
      ],
    });

    return {
      appointments: appointments.map((appt) => ({
        id: appt.id,
        status: appt.status,
        createdAt: appt.createdAt,
        patient: appt.patient,
        slot: {
          id: appt.slot.id,
          clinicDate: appt.slot.clinicDate.toISOString().slice(0, 10),
          startTime: appt.slot.startTime,
          endTime: appt.slot.endTime,
          capacity: appt.slot.capacity,
          isBookable: appt.slot.isBookable,
        },
        bookingId: appt.bookingId,
        ticketNumber: appt.queueEntries[0]?.ticketNumber ?? null,
        reasonForVisit: appt.queueEntries[0]?.reasonForVisit ?? null,
      })),
    };
  }
}
