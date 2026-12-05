import { MoveDirection } from '../dto/move-entry.dto';
import { moveEntryFlow } from './move-entry.helper';

describe('reordering the queue', () => {
  const first = new Date('2026-11-06T01:00:00.000Z');
  const second = new Date('2026-11-06T01:05:00.000Z');
  const setup = () => {
    const tx = {
      queueEntry: {
        findMany: jest.fn().mockResolvedValue([
          { id: 1, createdAt: first },
          { id: 2, createdAt: second },
        ]),
        update: jest.fn().mockResolvedValue({}),
      },
    };
    const prisma: any = {
      $transaction: jest.fn((run: (client: unknown) => unknown) => run(tx)),
      auditLog: { create: jest.fn().mockResolvedValue({}) },
    };
    const deps = {
      prisma,
      events: { emit: jest.fn() } as any,
      getOrderedWaitingEntries: jest.fn().mockResolvedValue([
        { id: 1, ticketNumber: 'W-001' },
        { id: 2, ticketNumber: 'W-002' },
      ]),
    };
    return { deps, tx };
  };

  it('trades places with the patient above', async () => {
    const { deps, tx } = setup();

    await moveEntryFlow(deps, 1, 2, MoveDirection.UP, 5);

    expect(tx.queueEntry.update).toHaveBeenCalledWith({ where: { id: 2 }, data: { createdAt: first } });
    expect(tx.queueEntry.update).toHaveBeenCalledWith({ where: { id: 1 }, data: { createdAt: second } });
  });

  it('cannot move the first patient higher', async () => {
    const { deps } = setup();

    await expect(moveEntryFlow(deps, 1, 1, MoveDirection.UP, 5)).rejects.toThrow(
      'This patient is already first in line.',
    );
  });
});
