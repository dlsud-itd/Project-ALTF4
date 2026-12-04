import { ConflictException, NotFoundException } from '@nestjs/common';
import { QueueSource } from '@prisma/client';
import { QueueWalkInService } from './queue-walk-in.service';
import { assertTodayWalkInCode, getTodayWalkInCode } from './walk-in-code.util';

describe('walk-in QR code', () => {
  // 11:00 PM on Nov 6 and 12:30 AM on Nov 7 in Manila.
  const beforeMidnight = new Date('2026-11-06T15:00:00.000Z');
  const afterMidnight = new Date('2026-11-06T16:30:00.000Z');

  it('stays the same all day and changes at midnight in Manila', () => {
    const morning = getTodayWalkInCode(new Date('2026-11-06T00:00:00.000Z'));
    expect(getTodayWalkInCode(beforeMidnight)).toEqual(morning);
    expect(getTodayWalkInCode(afterMidnight).clinic_date).toBe('2026-11-07');
    expect(getTodayWalkInCode(afterMidnight).code).not.toBe(morning.code);
  });

  it("accepts only today's code", () => {
    const { code } = getTodayWalkInCode(beforeMidnight);
    expect(assertTodayWalkInCode(code, beforeMidnight).code).toBe(code);
    expect(() => assertTodayWalkInCode(code, afterMidnight)).toThrow(
      NotFoundException,
    );
    expect(() => assertTodayWalkInCode('wrong', beforeMidnight)).toThrow(
      NotFoundException,
    );
  });
});

describe('QueueWalkInService.joinSelfWalkIn', () => {
  const dto = {
    patientId: 12,
    name: 'Jane Doe',
    phoneNumber: '+639171234567',
    reasonForVisit: 'Headache',
  };
  const queue = {
    id: 1,
    isOpen: true,
    nextNumber: 2,
    fallbackServiceMinutes: 15,
  };
  let tx: any;
  let service: QueueWalkInService;

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-11-06T02:00:00.000Z'));
    tx = {
      dailyQueue: {
        findUnique: jest.fn().mockResolvedValue(queue),
        update: jest.fn().mockResolvedValue(queue),
      },
      queueEntry: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({
          id: 9,
          createdAt: new Date(),
          status: 'WAITING',
          ticketNumber: 'W-001',
        }),
      },
    };
    const prisma: any = {
      systemSetting: { findUnique: jest.fn().mockResolvedValue(null) },
      queueEntry: { findFirst: jest.fn() },
      user: { findMany: jest.fn().mockResolvedValue([]) },
      $transaction: jest.fn((work) => work(tx)),
    };
    const queueRead: any = {
      getQueueOrThrow: jest.fn().mockResolvedValue(queue),
      hashTrackingToken: jest.fn().mockReturnValue('hash'),
      recordStatusHistory: jest.fn(),
      getQueuePositionAndWait: jest
        .fn()
        .mockResolvedValue({ position: 1, estimatedWaitMinutes: null }),
    };
    service = new QueueWalkInService(prisma, queueRead);
  });

  afterEach(() => jest.useRealTimers());

  it('creates a walk-in ticket that is not tied to any account', async () => {
    await service.joinSelfWalkIn(1, dto);

    expect(tx.queueEntry.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          patientId: null,
          source: QueueSource.WALK_IN,
        }),
      }),
    );
  });

  it('texts the patient a link back to the ticket', async () => {
    const notifications: any = {
      notifyWalkInTrackingSms: jest.fn().mockResolvedValue(undefined),
      createForRecipients: jest.fn(),
    };

    const ticket = await service.joinSelfWalkIn(1, dto, notifications);

    expect(notifications.notifyWalkInTrackingSms).toHaveBeenCalledWith(
      dto.phoneNumber,
      ticket.ticket_number,
      expect.stringMatching(new RegExp(`/ticket/${ticket.tracking_token}$`)),
    );
  });

  it('refuses a second active ticket for the same mobile number', async () => {
    tx.queueEntry.findFirst.mockResolvedValue({ id: 3 });

    await expect(service.joinSelfWalkIn(1, dto)).rejects.toThrow(
      ConflictException,
    );
    expect(tx.queueEntry.create).not.toHaveBeenCalled();
  });
});
