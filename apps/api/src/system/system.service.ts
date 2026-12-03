import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { successResponse } from '../common/api-response';

const SINGLETON_SETTING_ID = 1;

@Injectable()
export class SystemService {
  constructor(private readonly prisma: PrismaService) {}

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
    };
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
