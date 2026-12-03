import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { successResponse } from '../common/api-response';
import { QueueLifecycleService } from '../queue/queue-lifecycle.service';
import { SlotGenerationService } from '../slots/slot-generation.service';
import {
  ClinicHours,
  DEFAULT_CLINIC_HOURS,
  isValidClinicHours,
} from '../slots/clinic-hours.util';
import { UpdateClinicHoursDto } from './dto/update-clinic-hours.dto';

const SINGLETON_SETTING_ID = 1;

@Injectable()
export class SystemService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly slotGeneration: SlotGenerationService,
    private readonly queueLifecycle: QueueLifecycleService,
  ) {}

  async isMaintenanceMode(): Promise<boolean> {
    if (!this.prisma.systemSetting?.findUnique) {
      return false;
    }

    const row = await this.prisma.systemSetting.findUnique({
      where: { id: SINGLETON_SETTING_ID },
      select: { maintenanceMode: true },
    });
    return Boolean(row?.maintenanceMode);
  }

  async getStatus() {
    return {
      maintenanceMode: await this.isMaintenanceMode(),
      clinicHours: await this.getClinicHours(),
    };
  }

  async getClinicHours(): Promise<ClinicHours> {
    if (!this.prisma.systemSetting?.findUnique) {
      return DEFAULT_CLINIC_HOURS;
    }

    const row = await this.prisma.systemSetting.findUnique({
      where: { id: SINGLETON_SETTING_ID },
      select: {
        slotDurationMinutes: true,
        openingTime: true,
        closingTime: true,
        lunchStart: true,
        lunchEnd: true,
      },
    });
    if (!row) {
      return DEFAULT_CLINIC_HOURS;
    }

    const hours: ClinicHours = { ...row };
    return isValidClinicHours(hours) ? hours : DEFAULT_CLINIC_HOURS;
  }

  // Reports what a change would affect before the admin commits to it.
  async previewClinicHoursChange(regenerateFrom: string) {
    const bookedSlots =
      await this.slotGeneration.findBookedSlotsFrom(regenerateFrom);
    return {
      regenerateFrom,
      affectedSlots: bookedSlots.length,
      affectedAppointments: bookedSlots.reduce(
        (sum, slot) => sum + slot.appointments.length,
        0,
      ),
      dates: [
        ...new Set(
          bookedSlots.map((slot) =>
            slot.clinicDate.toISOString().slice(0, 10),
          ),
        ),
      ].sort(),
    };
  }

  /**
   * Saves the clinic hours, then regenerates slots from the chosen date.
   *
   * Bookings on replaced slots are cancelled first so their patients receive a
   * cancellation notice instead of being left pointing at a slot that no longer
   * exists.
   */
  async updateClinicHours(adminId: number, dto: UpdateClinicHoursDto) {
    const current = await this.getClinicHours();
    const next: ClinicHours = {
      slotDurationMinutes:
        dto.slotDurationMinutes ?? current.slotDurationMinutes,
      openingTime: dto.openingTime ?? current.openingTime,
      closingTime: dto.closingTime ?? current.closingTime,
      lunchStart: dto.lunchStart === undefined ? current.lunchStart : dto.lunchStart,
      lunchEnd: dto.lunchEnd === undefined ? current.lunchEnd : dto.lunchEnd,
    };

    if (!isValidClinicHours(next)) {
      throw new BadRequestException({
        code: 'INVALID_CLINIC_HOURS',
        message:
          'Clinic hours are inconsistent. Check the opening and closing times, the lunch window and the slot duration.',
      });
    }

    await this.prisma.systemSetting.upsert({
      where: { id: SINGLETON_SETTING_ID },
      update: { ...next, updatedById: adminId },
      create: { id: SINGLETON_SETTING_ID, ...next, updatedById: adminId },
    });

    const bookedSlots =
      await this.slotGeneration.findBookedSlotsFrom(dto.regenerateFrom);
    let cancelledAppointments = 0;
    for (const slot of bookedSlots) {
      for (const appointment of slot.appointments) {
        try {
          await this.queueLifecycle.cancelAppointment(appointment.id);
          cancelledAppointments += 1;
        } catch {
          // Fall through so one failure does not stop the regeneration.
        }
      }
    }

    const regenerated = await this.slotGeneration.regenerateFrom(
      dto.regenerateFrom,
    );

    await this.writeAuditEntry(adminId, current, next, dto.regenerateFrom, {
      replaced: regenerated.replaced,
      generated: regenerated.generated,
      cancelledAppointments,
    });

    const warnings =
      cancelledAppointments > 0
        ? [
            `${cancelledAppointments} appointment(s) fell on removed slots and were cancelled. Those patients have been notified.`,
          ]
        : [];

    return successResponse(
      'Clinic hours updated and future slots regenerated.',
      {
        clinicHours: next,
        regenerateFrom: dto.regenerateFrom,
        slotsReplaced: regenerated.replaced,
        slotsGenerated: regenerated.generated,
        daysRegenerated: regenerated.days,
        cancelledAppointments,
        warnings,
      },
    );
  }

  private async writeAuditEntry(
    adminId: number,
    previous: ClinicHours,
    next: ClinicHours,
    regenerateFrom: string,
    counts: { replaced: number; generated: number; cancelledAppointments: number },
  ) {
    try {
      await this.prisma.auditLog.create({
        data: {
          actorId: adminId,
          action: 'ADMIN_CLINIC_HOURS_UPDATED',
          entityTable: 'system_setting',
          entityId: SINGLETON_SETTING_ID,
          description: `Clinic hours changed; slots regenerated from ${regenerateFrom}`,
          oldValues: { ...previous },
          newValues: { ...next, regenerateFrom, ...counts },
        },
      });
    } catch {
      // Non-blocking audit log
    }
  }

  async setMaintenanceMode(adminId: number, enabled: boolean) {
    const previous = await this.isMaintenanceMode();

    const updated = await this.prisma.systemSetting.upsert({
      where: { id: SINGLETON_SETTING_ID },
      update: {
        maintenanceMode: enabled,
        updatedById: adminId,
      },
      create: {
        id: SINGLETON_SETTING_ID,
        maintenanceMode: enabled,
        updatedById: adminId,
      },
      select: {
        maintenanceMode: true,
        updatedAt: true,
      },
    });

    try {
      await this.prisma.auditLog.create({
        data: {
          actorId: adminId,
          action: enabled
            ? 'ADMIN_MAINTENANCE_ENABLED'
            : 'ADMIN_MAINTENANCE_DISABLED',
          entityTable: 'system_setting',
          entityId: SINGLETON_SETTING_ID,
          description: enabled
            ? 'Administrator enabled system maintenance mode'
            : 'Administrator disabled system maintenance mode',
          oldValues: { maintenanceMode: previous },
          newValues: { maintenanceMode: updated.maintenanceMode },
        },
      });
    } catch {
      // Non-blocking audit log
    }

    return successResponse(
      enabled
        ? 'Maintenance mode enabled. Non-administrator access is now paused.'
        : 'Maintenance mode disabled. Normal system access restored.',
      {
        maintenanceMode: updated.maintenanceMode,
        updatedAt: updated.updatedAt.toISOString(),
      },
    );
  }
}
