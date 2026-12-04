import {
  BadRequestException,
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
import { QueueEventsService } from '../../queue/queue-events.service';
import { QueueLifecycleService } from '../../queue/queue-lifecycle.service';
import { AppointmentsService } from '../appointments.service';
import {
  mockPrismaService,
  mockQueueEvents,
  mockQueueLifecycle,
  resetAllMocks,
} from '../test-utils/appointment-mocks';

describe('AppointmentsService – cancelAppointment & archiveAppointment', () => {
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

  describe('cancelAppointment', () => {
    it('successfully cancels a booked appointment', async () => {
      mockPrismaService.appointment.findUnique.mockResolvedValue({
        id: 1, patientId: 101, status: AppointmentStatus.BOOKED, slot: { id: 10 },
      });
      mockQueueLifecycle.cancelAppointment.mockResolvedValue([
        { id: 70, dailyQueueId: 21, ticketNumber: 'A-001', status: 'CANCELLED' },
      ]);
      mockPrismaService.auditLog.create.mockResolvedValue({ id: 2 });

      const result = await service.cancelAppointment(101, 1);
      expect(result.message).toBe('Appointment cancelled successfully');
      expect(mockQueueLifecycle.cancelAppointment).toHaveBeenCalledWith(1, expect.any(Date));
      expect(mockQueueEvents.emit).toHaveBeenCalledWith(21, 'queue:updated', expect.objectContaining({ status: 'CANCELLED' }));
    });

    it('rejects cancelling an appointment that does not exist', async () => {
      mockPrismaService.appointment.findUnique.mockResolvedValue(null);
      await expect(service.cancelAppointment(101, 999)).rejects.toThrow(NotFoundException);
    });

    it('rejects cancelling an appointment of another patient', async () => {
      mockPrismaService.appointment.findUnique.mockResolvedValue({
        id: 1, patientId: 999, status: AppointmentStatus.BOOKED,
      });
      await expect(service.cancelAppointment(101, 1)).rejects.toThrow(ForbiddenException);
    });

    it('rejects cancelling an already cancelled appointment', async () => {
      mockPrismaService.appointment.findUnique.mockResolvedValue({
        id: 1, patientId: 101, status: AppointmentStatus.CANCELLED,
      });
      await expect(service.cancelAppointment(101, 1)).rejects.toThrow(BadRequestException);
    });
  });

  describe('archiveAppointment', () => {
    it('soft archives an eligible past cancelled appointment', async () => {
      mockPrismaService.appointment.findUnique.mockResolvedValue({
        id: 1, patientId: 101, status: AppointmentStatus.CANCELLED, archived: false,
        slot: { clinicDate: new Date('2000-11-12T00:00:00.000Z'), endTime: '10:30' },
      });
      mockPrismaService.appointment.update.mockResolvedValue({ id: 1 });

      await expect(service.archiveAppointment(101, 1)).resolves.toEqual({ message: 'Appointment archived successfully' });
      expect(mockPrismaService.appointment.update).toHaveBeenCalledWith({ where: { id: 1 }, data: { archived: true } });
    });

    it('rejects active appointments and appointments owned by another patient', async () => {
      mockPrismaService.appointment.findUnique.mockResolvedValue({
        id: 1, patientId: 101, status: AppointmentStatus.BOOKED, archived: false,
        slot: { clinicDate: new Date('2000-11-12T00:00:00.000Z'), endTime: '10:30' },
      });
      await expect(service.archiveAppointment(101, 1)).rejects.toThrow(BadRequestException);

      mockPrismaService.appointment.findUnique.mockResolvedValue({
        id: 1, patientId: 999, status: AppointmentStatus.CANCELLED, archived: false,
        slot: { clinicDate: new Date('2000-11-12T00:00:00.000Z'), endTime: '10:30' },
      });
      await expect(service.archiveAppointment(101, 1)).rejects.toThrow(ForbiddenException);
      expect(mockPrismaService.appointment.update).not.toHaveBeenCalled();
    });
  });
});
