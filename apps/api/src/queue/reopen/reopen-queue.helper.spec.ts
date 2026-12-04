import { ConflictException } from '@nestjs/common';
import { reopenQueueFlow } from './reopen-queue.helper';

describe('reopenQueueFlow', () => {
  const now = new Date('2026-11-06T02:00:00.000Z');
  const build = (clinicDate: string) => {
    const prisma: any = {
      dailyQueue: {
        findUnique: jest.fn().mockResolvedValue({
          clinicDate: new Date(`${clinicDate}T00:00:00.000Z`),
        }),
        update: jest.fn(),
      },
    };
    const events: any = { emit: jest.fn() };
    return { prisma, events };
  };

  it("opens today's queue again and tells listeners", async () => {
    const deps = build('2026-11-06');

    await expect(reopenQueueFlow(deps, 1, now)).resolves.toMatchObject({
      is_open: true,
    });
    expect(deps.prisma.dailyQueue.update).toHaveBeenCalledWith({
      where: { id: 1 },
      data: { isOpen: true },
    });
    expect(deps.events.emit).toHaveBeenCalled();
  });

  it("refuses an earlier day's queue", async () => {
    const deps = build('2026-11-05');

    await expect(reopenQueueFlow(deps, 1, now)).rejects.toThrow(ConflictException);
    expect(deps.prisma.dailyQueue.update).not.toHaveBeenCalled();
  });
});
