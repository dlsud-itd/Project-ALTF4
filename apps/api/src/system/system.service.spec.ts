import { PrismaService } from '../prisma/prisma.service';
import { QueueLifecycleService } from '../queue/queue-lifecycle.service';
import { SlotGenerationService } from '../slots/slot-generation.service';
import { DEFAULT_CLINIC_HOURS } from '../slots/clinic-hours.util';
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
  const slotGeneration = {
    findBookedSlotsFrom: jest.fn(),
    regenerateFrom: jest.fn(),
  };
  const queueLifecycle = {
    cancelAppointment: jest.fn(),
  };

  let service: SystemService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new SystemService(
      prisma as unknown as PrismaService,
      slotGeneration as unknown as SlotGenerationService,
      queueLifecycle as unknown as QueueLifecycleService,
    );
  });

  it('returns false when maintenance setting row does not exist', async () => {
    prisma.systemSetting.findUnique.mockResolvedValue(null);

    await expect(service.isMaintenanceMode()).resolves.toBe(false);
    await expect(service.getStatus()).resolves.toEqual({
      maintenanceMode: false,
      clinicHours: DEFAULT_CLINIC_HOURS,
    });
  });

  it.each([
    [undefined, 0, 1],
    ['KEEP' as const, 0, 1],
    ['CANCEL' as const, 1, 0],
  ])(
    'handles active bookings when hours change (%s)',
    async (bookingAction, cancelled, kept) => {
      prisma.systemSetting.findUnique.mockResolvedValue(null);
      slotGeneration.findBookedSlotsFrom.mockResolvedValue([
        {
          clinicDate: new Date('2026-12-07T00:00:00.000Z'),
          startTime: '08:00',
          endTime: '08:30',
          appointments: [{ id: 7, patientId: 3 }],
        },
      ]);
      slotGeneration.regenerateFrom.mockResolvedValue({
        replaced: 0,
        generated: 0,
        days: 1,
      });

      const res = await service.updateClinicHours(99, {
        slotDurationMinutes: 45,
        regenerateFrom: '2026-12-07',
        bookingAction,
      });

      expect(queueLifecycle.cancelAppointment).toHaveBeenCalledTimes(cancelled);
      expect(res).toMatchObject({
        cancelledAppointments: cancelled,
        keptAppointments: kept,
      });
    },
  );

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
