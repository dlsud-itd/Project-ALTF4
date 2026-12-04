import { PrismaService } from '../prisma/prisma.service';
import { SlotGenerationService } from './slot-generation.service';

describe('SlotGenerationService – regenerateFrom', () => {
  const date = new Date('2026-12-07T00:00:00.000Z');
  const booked = { id: 1, clinicDate: date, startTime: '08:00', endTime: '08:30' };
  const history = { id: 2, clinicDate: date, startTime: '13:00', endTime: '13:30' };
  const prisma = {
    clinicSlot: {
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      findMany: jest
        .fn()
        .mockResolvedValueOnce([history])
        .mockResolvedValueOnce([booked, history]),
      updateMany: jest.fn(),
      createMany: jest.fn(),
    },
    systemSetting: {
      findUnique: jest.fn().mockResolvedValue({
        slotDurationMinutes: 45,
        openingTime: '08:00',
        closingTime: '17:00',
        lunchStart: '12:00',
        lunchEnd: '13:00',
      }),
    },
  };

  it('keeps slots with booking records and builds around active bookings', async () => {
    const service = new SlotGenerationService(prisma as unknown as PrismaService);

    await service.regenerateFrom('2026-12-07', 0, new Date('2026-12-07T01:00:00.000Z'));

    expect(prisma.clinicSlot.deleteMany).toHaveBeenCalledWith({
      where: { clinicDate: { in: [date] }, appointments: { none: {} } },
    });
    expect(prisma.clinicSlot.updateMany).toHaveBeenCalledWith({
      where: { id: { in: [2] } },
      data: { isBookable: false },
    });
    const starts = prisma.clinicSlot.createMany.mock.calls[0][0].data.map(
      (slot: { startTime: string }) => slot.startTime,
    );
    expect(starts).not.toContain('08:00');
    expect(starts).toContain('08:45');
    expect(starts).toContain('13:00');
  });
});
