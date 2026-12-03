import { PrismaService } from '../prisma/prisma.service';
import { SystemService } from './system.service';

describe('SystemService', () => {
  const prisma = {
    systemSetting: {
      findUnique: jest.fn(),
      upsert: jest.fn(),
    },
    auditLog: {
      create: jest.fn(),
    },
  };

  let service: SystemService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new SystemService(prisma as unknown as PrismaService);
  });

  it('returns false when maintenance setting row does not exist', async () => {
    prisma.systemSetting.findUnique.mockResolvedValue(null);

    await expect(service.isMaintenanceMode()).resolves.toBe(false);
    await expect(service.getStatus()).resolves.toEqual({
      maintenanceMode: false,
    });
  });

  it('enables maintenance mode, upserts singleton row, and creates audit log', async () => {
    prisma.systemSetting.findUnique.mockResolvedValue({ maintenanceMode: false });
    const updatedAt = new Date('2026-12-03T12:00:00.000Z');
    prisma.systemSetting.upsert.mockResolvedValue({
      maintenanceMode: true,
      updatedAt,
    });
    prisma.auditLog.create.mockResolvedValue({ id: 1 });

    const res = await service.setMaintenanceMode(99, true);

    expect(prisma.systemSetting.upsert).toHaveBeenCalledWith({
      where: { id: 1 },
      update: { maintenanceMode: true, updatedById: 99 },
      create: { id: 1, maintenanceMode: true, updatedById: 99 },
      select: { maintenanceMode: true, updatedAt: true },
    });
    expect(prisma.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        actorId: 99,
        action: 'ADMIN_MAINTENANCE_ENABLED',
        oldValues: { maintenanceMode: false },
        newValues: { maintenanceMode: true },
      }),
    });
    expect(res).toMatchObject({
      maintenanceMode: true,
      updatedAt: updatedAt.toISOString(),
    });
  });

  it('disables maintenance mode and creates audit log', async () => {
    prisma.systemSetting.findUnique.mockResolvedValue({ maintenanceMode: true });
    prisma.systemSetting.upsert.mockResolvedValue({
      maintenanceMode: false,
      updatedAt: new Date('2026-12-03T12:05:00.000Z'),
    });
    prisma.auditLog.create.mockResolvedValue({ id: 2 });

    const res = await service.setMaintenanceMode(99, false);

    expect(res.maintenanceMode).toBe(false);
    expect(prisma.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: 'ADMIN_MAINTENANCE_DISABLED',
      }),
    });
  });
});
