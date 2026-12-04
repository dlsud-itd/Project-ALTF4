import { jest } from '@jest/globals';
import { AppointmentStatus } from '@prisma/client';

export const mockPrismaService = {
  $queryRaw: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
  $transaction: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
  clinicSlot: {
    findUnique: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
  },
  appointment: {
    create: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    count: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    findFirst: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    findMany: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    findUnique: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    update: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
  },
  dailyQueue: {
    findUnique: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    findFirst: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    create: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    update: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
  },
  user: {
    findUnique: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
  },
  queueEntry: {
    findMany: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    findFirst: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    create: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    count: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    updateMany: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    delete: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
  },
  queueStatusHistory: {
    create: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
  },
  auditLog: {
    create: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
  },
};

export const mockQueueEvents = { emit: jest.fn() };
export const mockQueueLifecycle = {
  cancelAppointment: jest.fn<(...args: unknown[]) => Promise<unknown[]>>(),
};

export function resetAllMocks() {
  Object.values(mockPrismaService.clinicSlot).forEach((m) => m.mockReset());
  Object.values(mockPrismaService.appointment).forEach((m) => m.mockReset());
  Object.values(mockPrismaService.auditLog).forEach((m) => m.mockReset());
  Object.values(mockPrismaService.dailyQueue).forEach((m) => m.mockReset());
  Object.values(mockPrismaService.user).forEach((m) => m.mockReset());
  Object.values(mockPrismaService.queueEntry).forEach((m) => m.mockReset());
  Object.values(mockPrismaService.queueStatusHistory).forEach((m) =>
    m.mockReset(),
  );

  mockPrismaService.$transaction.mockImplementation(
    async (...args: unknown[]) => {
      const callback = args[0] as (
        tx: typeof mockPrismaService,
      ) => Promise<unknown>;
      return callback(mockPrismaService);
    },
  );
  mockPrismaService.$queryRaw.mockResolvedValue([]);
  mockPrismaService.$transaction.mockClear();
  mockPrismaService.appointment.findMany.mockResolvedValue([]);
  mockPrismaService.queueEntry.findMany.mockResolvedValue([]);
  mockPrismaService.queueEntry.count.mockResolvedValue(0);
  mockQueueLifecycle.cancelAppointment.mockResolvedValue([]);
  mockQueueEvents.emit.mockReset();
}

export const baseSlot = (overrides: Record<string, unknown> = {}) => ({
  id: 10,
  clinicDate: new Date('2026-11-12T00:00:00.000Z'),
  startTime: '09:00',
  endTime: '09:30',
  capacity: 2,
  isBookable: true,
  appointments: [],
  ...overrides,
});

export const baseAppointment = (overrides: Record<string, unknown> = {}) => ({
  id: 1,
  patientId: 101,
  status: AppointmentStatus.BOOKED,
  createdAt: new Date('2026-10-31T00:00:00.000Z'),
  patient: { id: 101, fullName: 'Patient One', affiliation: 'STUDENT' },
  slot: {
    id: 10,
    clinicDate: new Date('2026-11-12T00:00:00.000Z'),
    startTime: '10:00',
    endTime: '10:30',
    capacity: 2,
    isBookable: true,
  },
  ...overrides,
});
