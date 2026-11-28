import {
  ConflictException,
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
import { AppointmentStatus, NotificationType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationRecipientRole } from '../../notifications/notification-events';
import { NotificationsService } from '../../notifications/notifications.service';
import { MAX_ACTIVE_BOOKINGS } from '../../common/clinic.constants';
import { QueueEventsService } from '../../queue/queue-events.service';
import { QueueLifecycleService } from '../../queue/queue-lifecycle.service';
import { AppointmentsService } from '../appointments.service';
import { CreateAppointmentDto } from '../dto/create-appointment.dto';
import {
  mockPrismaService,
  mockQueueEvents,
  mockQueueLifecycle,
  resetAllMocks,
} from '../test-utils/appointment-mocks';

describe('AppointmentsService – bookAppointment', () => {
  let service: AppointmentsService;

  const patientId = 101;
  const dto: CreateAppointmentDto = { slotId: 10, reasonForVisit: 'General checkup' };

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

  it('successfully books into an available slot', async () => {
    mockPrismaService.clinicSlot.findUnique.mockResolvedValue({
      id: 10, clinicDate: new Date('2026-11-12T00:00:00.000Z'),
      startTime: '09:00', endTime: '09:30', capacity: 2, isBookable: true, appointments: [],
    });
    mockPrismaService.appointment.findFirst.mockResolvedValue(null);
    mockPrismaService.appointment.create.mockResolvedValue({
      id: 50, patientId, slotId: 10, status: AppointmentStatus.BOOKED,
      createdAt: new Date('2026-10-31T00:00:00.000Z'),
    });
    mockPrismaService.user.findUnique.mockResolvedValue({ fullName: 'Patient One' });
    mockPrismaService.dailyQueue.findUnique.mockResolvedValue({ id: 21, nextNumber: 1, fallbackServiceMinutes: 15 });
    mockPrismaService.dailyQueue.update.mockResolvedValue({ id: 21, nextNumber: 2, fallbackServiceMinutes: 15 });
    mockPrismaService.queueEntry.create.mockResolvedValue({ id: 70, ticketNumber: 'A-001', createdAt: new Date('2026-10-31T00:00:00.000Z') });
    mockPrismaService.queueEntry.count.mockResolvedValue(0);
    mockPrismaService.auditLog.create.mockResolvedValue({ id: 1 });

    const result = await service.bookAppointment(patientId, dto);

    expect(result.message).toBe('Appointment booked successfully');
    expect(result.appointment.id).toBe(50);
    expect(result.appointment.slot.remainingCapacity).toBe(1);
    expect(mockPrismaService.$transaction).toHaveBeenCalled();
    expect(mockPrismaService.queueEntry.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ appointmentId: 50, status: 'WAITING' }) }),
    );
    expect(mockQueueEvents.emit).toHaveBeenCalledWith(21, 'queue:updated', expect.objectContaining({ status: 'WAITING' }));
    expect(mockPrismaService.$queryRaw).toHaveBeenCalled();
  });

  it('rejects bookings at the active-booking limit inside the locked transaction', async () => {
    mockPrismaService.clinicSlot.findUnique.mockResolvedValue({
      id: 10, clinicDate: new Date('2026-11-12T00:00:00.000Z'),
      startTime: '09:00', endTime: '09:30', capacity: 4, isBookable: true, appointments: [],
    });
    mockPrismaService.appointment.findFirst.mockResolvedValue(null);
    mockPrismaService.appointment.findMany.mockResolvedValue(
      Array.from({ length: MAX_ACTIVE_BOOKINGS }, () => ({
        status: AppointmentStatus.BOOKED,
        slot: { clinicDate: new Date('2026-11-12T00:00:00.000Z'), endTime: '09:30' },
      })),
    );

    await expect(service.bookAppointment(patientId, dto)).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'MAX_ACTIVE_BOOKINGS' }),
    });
    expect(mockPrismaService.$queryRaw).toHaveBeenCalled();
    expect(mockPrismaService.appointment.create).not.toHaveBeenCalled();
  });

  it('rejects booking when slot does not exist', async () => {
    mockPrismaService.clinicSlot.findUnique.mockResolvedValue(null);
    await expect(service.bookAppointment(patientId, dto)).rejects.toThrow(NotFoundException);
  });

  it('rejects booking when slot is not bookable', async () => {
    mockPrismaService.clinicSlot.findUnique.mockResolvedValue({
      id: 10, capacity: 2, isBookable: false, appointments: [],
    });
    await expect(service.bookAppointment(patientId, dto)).rejects.toThrow(ConflictException);
  });

  it('rejects booking when the slot end time has passed', async () => {
    mockPrismaService.clinicSlot.findUnique.mockResolvedValue({
      id: 10, clinicDate: new Date('2000-11-12T00:00:00.000Z'),
      startTime: '09:00', endTime: '09:30', capacity: 2, isBookable: true, appointments: [],
    });
    await expect(service.bookAppointment(patientId, dto)).rejects.toThrow(ConflictException);
    expect(mockPrismaService.$transaction).not.toHaveBeenCalled();
  });

  it('rejects booking when slot is full (capacity reached)', async () => {
    mockPrismaService.clinicSlot.findUnique.mockResolvedValue({
      id: 10, capacity: 1, isBookable: true,
      appointments: [{ id: 1, patientId: 99, status: AppointmentStatus.BOOKED }],
    });
    await expect(service.bookAppointment(patientId, dto)).rejects.toThrow(ConflictException);
  });

  it('rejects booking when patient already has an active appointment for the slot', async () => {
    mockPrismaService.clinicSlot.findUnique.mockResolvedValue({
      id: 10, capacity: 2, isBookable: true,
      appointments: [{ id: 1, patientId, status: AppointmentStatus.BOOKED }],
    });
    await expect(service.bookAppointment(patientId, dto)).rejects.toThrow(ConflictException);
  });

  it('rejects booking when patient already has an active appointment at that time', async () => {
    mockPrismaService.clinicSlot.findUnique.mockResolvedValue({
      id: 10, clinicDate: new Date('2026-11-12T00:00:00.000Z'),
      startTime: '09:00', endTime: '09:30', capacity: 2, isBookable: true, appointments: [],
    });
    mockPrismaService.appointment.findFirst.mockResolvedValue({ id: 42, patientId, status: AppointmentStatus.BOOKED });
    await expect(service.bookAppointment(patientId, dto)).rejects.toThrow(ConflictException);
  });

  it('dispatches BOOKING_CONFIRMATION when a patient books an appointment', async () => {
    const notificationsMock = {
      createForRecipients: jest.fn<Promise<number>, unknown[]>().mockResolvedValue(1),
    };
    const notifiedService = new AppointmentsService(
      mockPrismaService as unknown as PrismaService,
      mockQueueEvents as unknown as QueueEventsService,
      mockQueueLifecycle as unknown as QueueLifecycleService,
      notificationsMock as unknown as NotificationsService,
    );

    const futureDate = new Date('2026-12-01T00:00:00.000Z');
    mockPrismaService.clinicSlot.findUnique.mockResolvedValue({
      id: 10, clinicDate: futureDate, startTime: '09:00', endTime: '09:30',
      capacity: 3, isBookable: true, appointments: [],
    });
    mockPrismaService.appointment.findFirst.mockResolvedValue(null);
    mockPrismaService.appointment.create.mockResolvedValue({
      id: 55, patientId: 101, slotId: 10, status: AppointmentStatus.BOOKED,
      createdAt: new Date('2026-11-01T00:00:00.000Z'),
      slot: { id: 10, clinicDate: futureDate, startTime: '09:00', endTime: '09:30', capacity: 3, isBookable: true },
    });
    mockPrismaService.user.findUnique.mockResolvedValue({ fullName: 'Juan Dela Cruz', phoneNumber: '+639171234567' });
    mockPrismaService.dailyQueue.findUnique.mockResolvedValue({ id: 5, clinicDate: futureDate, nextNumber: 1, isOpen: true, fallbackServiceMinutes: 15 });
    mockPrismaService.dailyQueue.update.mockResolvedValue({ id: 5, nextNumber: 2 });
    mockPrismaService.queueEntry.create.mockResolvedValue({ id: 99, ticketNumber: 'A-001', createdAt: new Date('2026-11-01T00:00:00.000Z') });

    await notifiedService.bookAppointment(101, { slotId: 10, reasonForVisit: 'Routine checkup' });

    expect(notificationsMock.createForRecipients).toHaveBeenCalledWith(
      { type: NotificationType.BOOKING_CONFIRMATION, context: { appointmentId: 55, appointmentDate: '2026-12-01', appointmentTime: '09:00' } },
      { [NotificationRecipientRole.PATIENT]: [101] },
    );
  });
});
