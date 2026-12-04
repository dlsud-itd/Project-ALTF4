/**
 * Thin smoke tests for the AppointmentsService facade.
 * Business-logic tests live in the per-domain spec files:
 *   - booking/appointment-booking.spec.ts
 *   - queries/appointment-queries.spec.ts
 *   - cancellation/appointment-cancellation.spec.ts
 *   - reschedule/appointment-reschedule.spec.ts
 */
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
} from '@jest/globals';
import { Test, TestingModule } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service';
import { QueueEventsService } from '../queue/queue-events.service';
import { QueueLifecycleService } from '../queue/queue-lifecycle.service';
import { AppointmentsService } from './appointments.service';
import {
  mockPrismaService,
  mockQueueEvents,
  mockQueueLifecycle,
  resetAllMocks,
} from './test-utils/appointment-mocks';

describe('AppointmentsService (facade)', () => {
  let service: AppointmentsService;

  beforeEach(async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-11-01T00:00:00.000Z'));
    resetAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AppointmentsService,
        { provide: PrismaService, useValue: mockPrismaService },
        { provide: QueueEventsService, useValue: mockQueueEvents },
        { provide: QueueLifecycleService, useValue: mockQueueLifecycle },
      ],
    }).compile();

    service = module.get<AppointmentsService>(AppointmentsService);
  });

  afterEach(() => { jest.useRealTimers(); });

  it('is defined', () => {
    expect(service).toBeDefined();
  });

  it('exposes expected public methods', () => {
    expect(typeof service.bookAppointment).toBe('function');
    expect(typeof service.findPatientAppointments).toBe('function');
    expect(typeof service.findAppointments).toBe('function');
    expect(typeof service.findAppointment).toBe('function');
    expect(typeof service.cancelAppointment).toBe('function');
    expect(typeof service.archiveAppointment).toBe('function');
    expect(typeof service.rescheduleAppointment).toBe('function');
  });
});
