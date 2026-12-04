import {
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
} from '@jest/globals';
import { Test, TestingModule } from '@nestjs/testing';
import { AppointmentStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { MAX_ACTIVE_BOOKINGS } from '../../common/clinic.constants';
import { QueueEventsService } from '../../queue/queue-events.service';
import { QueueLifecycleService } from '../../queue/queue-lifecycle.service';
import { AppointmentsService } from '../appointments.service';
import {
  mockPrismaService,
  mockQueueEvents,
  mockQueueLifecycle,
  resetAllMocks,
} from '../test-utils/appointment-mocks';

describe('AppointmentsService – findPatientAppointments & findAppointments & findAppointment', () => {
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

  describe('findPatientAppointments', () => {
    it('returns all appointments for the patient', async () => {
      mockPrismaService.appointment.findMany.mockResolvedValue([{
        id: 1, status: AppointmentStatus.BOOKED, createdAt: new Date('2026-10-31T00:00:00.000Z'),
        patient: { id: 101, fullName: 'Patient One', affiliation: 'STUDENT' },
        slot: { id: 10, clinicDate: new Date('2026-11-12T00:00:00.000Z'), startTime: '10:00', endTime: '10:30', capacity: 2, isBookable: true },
        queueEntries: [],
      }]);

      const result = await service.findPatientAppointments(101);
      expect(result.appointments).toHaveLength(1);
      expect(result.appointments[0].id).toBe(1);
      expect(result.appointments[0].slot.clinicDate).toBe('2026-11-12');
      expect(result.activeBookingCount).toBe(1);
      expect(result.maxActiveBookings).toBe(MAX_ACTIVE_BOOKINGS);
    });

    it('counts only unexpired booked appointments toward the active limit', async () => {
      const statuses = [
        AppointmentStatus.BOOKED, AppointmentStatus.CANCELLED,
        AppointmentStatus.COMPLETED, AppointmentStatus.NO_SHOW,
      ];
      mockPrismaService.appointment.findMany.mockResolvedValue(
        statuses.map((status, index) => ({
          id: index + 1, status, createdAt: new Date('2026-10-31T00:00:00.000Z'),
          patient: { id: 101, fullName: 'Patient One', affiliation: 'STUDENT' },
          slot: { id: index + 10, clinicDate: new Date('2026-11-12T00:00:00.000Z'), startTime: '10:00', endTime: '10:30', capacity: 2, isBookable: true },
          queueEntries: [],
        })),
      );

      const result = await service.findPatientAppointments(101);
      expect(result.activeBookingCount).toBe(1);
    });

    it('does not count booked appointments whose slots have already passed', async () => {
      mockPrismaService.appointment.findMany.mockResolvedValue([
        {
          id: 1, status: AppointmentStatus.BOOKED, createdAt: new Date('2026-10-31T00:00:00.000Z'),
          patient: { id: 101, fullName: 'Patient One', affiliation: 'STUDENT' },
          slot: { id: 10, clinicDate: new Date('2026-10-31T00:00:00.000Z'), startTime: '10:00', endTime: '10:30', capacity: 2, isBookable: true },
          queueEntries: [],
        },
        {
          id: 2, status: AppointmentStatus.BOOKED, createdAt: new Date('2026-10-31T00:00:00.000Z'),
          patient: { id: 101, fullName: 'Patient One', affiliation: 'STUDENT' },
          slot: { id: 11, clinicDate: new Date('2026-11-12T00:00:00.000Z'), startTime: '10:00', endTime: '10:30', capacity: 2, isBookable: true },
          queueEntries: [],
        },
      ]);

      const result = await service.findPatientAppointments(101);
      expect(result.activeBookingCount).toBe(1);
    });

    it('returns every active queue ticket with its current position and completed-ticket estimate', async () => {
      mockPrismaService.appointment.findMany.mockResolvedValue([{
        id: 1, status: AppointmentStatus.BOOKED, createdAt: new Date('2026-10-31T00:00:00.000Z'),
        patient: { id: 101, fullName: 'Patient One', affiliation: 'STUDENT' },
        slot: { id: 10, clinicDate: new Date('2026-11-12T00:00:00.000Z'), startTime: '10:00', endTime: '10:30', capacity: 2, isBookable: true },
        queueEntries: [
          { id: 31, ticketNumber: 'A-005', queueNumber: 5, status: 'CALLED', dailyQueueId: 21, roomNumber: 'Counter 1', dailyQueue: { fallbackServiceMinutes: 15 } },
          { id: 32, ticketNumber: 'A-006', queueNumber: 6, status: 'WAITING', dailyQueueId: 21, roomNumber: null, dailyQueue: { fallbackServiceMinutes: 15 } },
        ],
      }]);
      mockPrismaService.queueEntry.findMany.mockResolvedValue([
        { consultationStartedAt: new Date('2026-11-12T08:00:00.000Z'), completedAt: new Date('2026-11-12T08:10:00.000Z') },
        { consultationStartedAt: new Date('2026-11-12T08:10:00.000Z'), completedAt: new Date('2026-11-12T08:20:00.000Z') },
        { consultationStartedAt: new Date('2026-11-12T08:20:00.000Z'), completedAt: new Date('2026-11-12T08:30:00.000Z') },
      ]);
      mockPrismaService.queueEntry.count.mockResolvedValueOnce(0).mockResolvedValueOnce(1);

      const result = await service.findPatientAppointments(101);
      const ticketEntries = result.appointments[0].reservedQueueEntries;

      expect(ticketEntries).toMatchObject([
        { ticketNumber: 'A-005', status: 'CALLED', positionInQueue: 1, estimatedWaitMinutes: 0, roomNumber: 'Counter 1' },
        { ticketNumber: 'A-006', status: 'WAITING', positionInQueue: 2, estimatedWaitMinutes: 10 },
      ]);
      expect(result.appointments[0].reservedQueueEntry).toEqual(ticketEntries[0]);
    });
  });

  describe('findAppointments', () => {
    it('limits patient results to the authenticated patient', async () => {
      mockPrismaService.appointment.findMany.mockResolvedValue([]);
      await service.findAppointments(101, 'PATIENT');
      expect(mockPrismaService.appointment.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { patientId: 101, archived: false } }),
      );
    });

    it('allows staff to list appointments and returns limited patient data', async () => {
      mockPrismaService.appointment.findMany.mockResolvedValue([{
        id: 1, status: AppointmentStatus.BOOKED, createdAt: new Date('2026-10-31T00:00:00.000Z'),
        patient: { id: 101, fullName: 'Patient One', affiliation: 'STUDENT' },
        slot: { id: 10, clinicDate: new Date('2026-11-12T00:00:00.000Z'), startTime: '10:00', endTime: '10:30', capacity: 2, isBookable: true },
        queueEntries: [],
      }]);

      const result = await service.findAppointments(202, 'STAFF');
      expect(mockPrismaService.appointment.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: {} }),
      );
      expect(result.appointments[0].patient).toEqual({ id: 101, fullName: 'Patient One', affiliation: 'STUDENT' });
    });
  });

  describe('findAppointment', () => {
    const appointment = {
      id: 1, patientId: 101, status: AppointmentStatus.BOOKED,
      createdAt: new Date('2026-10-31T00:00:00.000Z'),
      patient: { id: 101, fullName: 'Patient One', affiliation: 'STUDENT' },
      slot: { id: 10, clinicDate: new Date('2026-11-12T00:00:00.000Z'), startTime: '10:00', endTime: '10:30', capacity: 2, isBookable: true },
      queueEntries: [],
    };

    it('returns details for the owning patient', async () => {
      mockPrismaService.appointment.findUnique.mockResolvedValue(appointment);
      const result = await service.findAppointment(101, 'PATIENT', 1);
      expect(result.appointment.id).toBe(1);
      expect(result.appointment.slot.clinicDate).toBe('2026-11-12');
    });

    it('allows staff to view appointment details', async () => {
      mockPrismaService.appointment.findUnique.mockResolvedValue(appointment);
      await expect(service.findAppointment(202, 'STAFF', 1)).resolves.toMatchObject({ appointment: { id: 1 } });
    });

    it('rejects patients viewing another patient appointment', async () => {
      mockPrismaService.appointment.findUnique.mockResolvedValue(appointment);
      await expect(service.findAppointment(202, 'PATIENT', 1)).rejects.toThrow(ForbiddenException);
    });

    it('returns not found for a missing appointment', async () => {
      mockPrismaService.appointment.findUnique.mockResolvedValue(null);
      await expect(service.findAppointment(101, 'PATIENT', 999)).rejects.toThrow(NotFoundException);
    });
  });
});
