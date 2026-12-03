import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, ConflictException } from '@nestjs/common';
import {
  AccessRole,
  AppointmentStatus,
  ClinicAffiliation,
  NotificationType,
} from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { AdminNotificationsService } from '../notifications/admin/admin-notifications.service';
import { EmailChannelService } from '../notifications/channels/email-channel.service';
import { AdminCreateUserDto } from './dto/create-user.dto';
import { AdminUpdateUserDto } from './dto/update-user.dto';
import { AdminService } from './admin.service';
import { PrismaService } from '../prisma/prisma.service';

describe('AdminService', () => {
  let service: AdminService;
  let adminNotifications: { notifyActiveAdmins: jest.Mock };
  let emailChannel: { send: jest.Mock };
  let prisma: {
    user: {
      findMany: jest.Mock;
      findUnique: jest.Mock;
      findFirst: jest.Mock;
      create: jest.Mock;
      update: jest.Mock;
      count: jest.Mock;
    };
    appointment: {
      count: jest.Mock;
      findMany: jest.Mock;
    };
    queueEntry: {
      count: jest.Mock;
      findMany: jest.Mock;
    };
    auditLog: {
      create: jest.Mock;
      findMany: jest.Mock;
      count: jest.Mock;
    };
  };

  beforeEach(async () => {
    adminNotifications = {
      notifyActiveAdmins: jest.fn().mockResolvedValue(1),
    };
    emailChannel = { send: jest.fn().mockResolvedValue(true) };
    prisma = {
      user: {
        findMany: jest.fn(),
        findUnique: jest.fn(),
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn(),
        update: jest.fn(),
        count: jest.fn(),
      },
      appointment: {
        count: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
      },
      queueEntry: {
        count: jest.fn().mockResolvedValue(0),
        findMany: jest.fn().mockResolvedValue([]),
      },
      auditLog: {
        create: jest.fn().mockResolvedValue({ id: 1 }),
        findMany: jest.fn(),
        count: jest.fn(),
      },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AdminService,
        { provide: PrismaService, useValue: prisma },
        { provide: AdminNotificationsService, useValue: adminNotifications },
        { provide: EmailChannelService, useValue: emailChannel },
      ],
    }).compile();

    service = module.get<AdminService>(AdminService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('getUsers', () => {
    it('should return mapped users with counts', async () => {
      prisma.user.findMany.mockResolvedValue([
        {
          id: 1,
          fullName: 'Test User',
          email: 'test@example.com',
          role: AccessRole.STAFF,
          affiliation: ClinicAffiliation.STAFF,
          isActive: true,
          createdAt: new Date(),
          updatedAt: new Date(),
          _count: { appointments: 2, queueEntries: 5 },
        },
      ]);

      const res = await service.getUsers();
      expect(res.users).toHaveLength(1);
      expect(res.users[0].appointmentCount).toBe(2);
      expect(res.users[0].queueCount).toBe(5);
      expect(res.users[0].activeBookingCount).toBe(0);
    });
  });

  describe('createUser', () => {
    it('should reject non-@dlsud.edu.ph email addresses in service and DTO', async () => {
      await expect(
        service.createUser(99, {
          fullName: 'External User',
          email: 'external@gmail.com',
          phoneNumber: '+639171234567',
          password: 'Password123!',
          role: AccessRole.PATIENT,
          affiliation: ClinicAffiliation.STUDENT,
        }),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.user.create).not.toHaveBeenCalled();

      const invalidDto = plainToInstance(AdminCreateUserDto, {
        fullName: 'External User',
        email: 'external@gmail.com',
        phoneNumber: '09171234567',
        password: 'Password123!',
        role: AccessRole.STAFF,
        affiliation: ClinicAffiliation.STAFF,
      });
      const invalidErrors = await validate(invalidDto);
      expect(invalidErrors.some((e) => e.property === 'email')).toBe(true);

      const validDto = plainToInstance(AdminCreateUserDto, {
        fullName: 'DLSUD Staff',
        email: 'staff@dlsud.edu.ph',
        phoneNumber: '09171234567',
        password: 'Password123!',
        role: AccessRole.STAFF,
        affiliation: ClinicAffiliation.STAFF,
      });
      const validErrors = await validate(validDto);
      expect(validErrors).toHaveLength(0);
    });

    it('should throw ConflictException if email exists', async () => {
      prisma.user.findUnique.mockResolvedValue({
        id: 1,
        email: 'dup@dlsud.edu.ph',
      });

      await expect(
        service.createUser(99, {
          fullName: 'Dup',
          email: 'dup@dlsud.edu.ph',
          phoneNumber: '+639171234567',
          password: 'Password123!',
          role: AccessRole.PATIENT,
          affiliation: ClinicAffiliation.STUDENT,
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('should throw ConflictException if phone number is already in use', async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      prisma.user.findFirst.mockResolvedValue({ id: 5 });

      await expect(
        service.createUser(99, {
          fullName: 'Dup Phone',
          email: 'unique@dlsud.edu.ph',
          phoneNumber: '+639171234567',
          password: 'Password123!',
          role: AccessRole.PATIENT,
          affiliation: ClinicAffiliation.STUDENT,
        }),
      ).rejects.toThrow('Phone number is already registered');
      expect(prisma.user.create).not.toHaveBeenCalled();
    });
  });

  describe('createUser without a password', () => {
    it('generates one, emails it to the user and keeps it out of the response', async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      prisma.user.create.mockResolvedValue({
        id: 7,
        fullName: 'New Person',
        email: 'new@dlsud.edu.ph',
        role: AccessRole.PATIENT,
        affiliation: ClinicAffiliation.STUDENT,
      });

      const res = await service.createUser(99, {
        fullName: 'New Person',
        email: 'new@dlsud.edu.ph',
        phoneNumber: '+639171234567',
        role: AccessRole.PATIENT,
        affiliation: ClinicAffiliation.STUDENT,
      });

      const sent = emailChannel.send.mock.calls[0][0];
      const password = sent.credentials!.password;
      expect(password).toHaveLength(12);
      expect(sent.to).toBe('new@dlsud.edu.ph');
      expect(password).toMatch(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9\s]).*$/);
      expect(res).toMatchObject({ emailSent: true });
      expect(JSON.stringify(res)).not.toContain(password);
    });
  });

  describe('updateUser password', () => {
    it('emails a password the administrator sets', async () => {
      const person = {
        id: 7,
        fullName: 'Reset Person',
        email: 'reset@dlsud.edu.ph',
        role: AccessRole.PATIENT,
        isActive: true,
      };
      prisma.user.findUnique.mockResolvedValue(person);
      prisma.user.update.mockResolvedValue(person);

      const res = await service.updateUser(99, 7, { password: 'Fresh-Pass9' });

      expect(emailChannel.send.mock.calls[0][0].credentials?.password).toBe('Fresh-Pass9');
      expect(res).toMatchObject({ emailSent: true });
      expect(JSON.stringify(res)).not.toContain('Fresh-Pass9');
    });
  });

  describe('updateUser', () => {
    it('should prevent admin from deactivating self', async () => {
      prisma.user.findUnique.mockResolvedValue({
        id: 99,
        role: AccessRole.ADMIN,
        isActive: true,
      });

      await expect(
        service.updateUser(99, 99, { isActive: false }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should allow empty phoneNumber on AdminUpdateUserDto (keep current) while rejecting invalid non-empty numbers', async () => {
      const blankPhoneDto = plainToInstance(AdminUpdateUserDto, {
        fullName: 'Updated Name',
        phoneNumber: '   ',
      });
      expect(blankPhoneDto.phoneNumber).toBeUndefined();
      expect(await validate(blankPhoneDto)).toHaveLength(0);

      const invalidPhoneDto = plainToInstance(AdminUpdateUserDto, {
        phoneNumber: '12345',
      });
      const errors = await validate(invalidPhoneDto);
      expect(errors.some((e) => e.property === 'phoneNumber')).toBe(true);
    });

    it('should prevent admin from demoting self', async () => {
      prisma.user.findUnique.mockResolvedValue({
        id: 99,
        role: AccessRole.ADMIN,
        isActive: true,
      });

      await expect(
        service.updateUser(99, 99, { role: AccessRole.PATIENT }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should block suspending an account with a non-expired BOOKED appointment', async () => {
      prisma.user.findUnique.mockResolvedValue({
        id: 10,
        fullName: 'Patient Active',
        email: 'active@dlsud.edu.ph',
        role: AccessRole.PATIENT,
        isActive: true,
      });
      prisma.appointment.findMany.mockResolvedValue([
        {
          status: AppointmentStatus.BOOKED,
          slot: {
            clinicDate: new Date('2099-12-01T00:00:00.000Z'),
            endTime: '17:00',
          },
        },
      ]);

      await expect(
        service.updateUser(99, 10, { isActive: false }),
      ).rejects.toThrow(ConflictException);
      expect(prisma.user.update).not.toHaveBeenCalled();
      expect(adminNotifications.notifyActiveAdmins).toHaveBeenCalledWith(
        expect.objectContaining({
          type: NotificationType.ADMIN_ACCOUNT_EVENT,
        }),
      );
    });

    it('should allow suspending an account whose BOOKED appointment has already expired', async () => {
      prisma.user.findUnique.mockResolvedValue({
        id: 10,
        fullName: 'Patient Past',
        email: 'past@dlsud.edu.ph',
        role: AccessRole.PATIENT,
        affiliation: ClinicAffiliation.STUDENT,
        isActive: true,
      });
      prisma.appointment.findMany.mockResolvedValue([
        {
          status: AppointmentStatus.BOOKED,
          slot: {
            clinicDate: new Date('2020-01-01T00:00:00.000Z'),
            endTime: '09:30',
          },
        },
      ]);
      prisma.user.update.mockResolvedValue({
        id: 10,
        fullName: 'Patient Past',
        email: 'past@dlsud.edu.ph',
        phoneNumber: null,
        role: AccessRole.PATIENT,
        affiliation: ClinicAffiliation.STUDENT,
        isActive: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const res = await service.updateUser(99, 10, { isActive: false });
      expect(res.user.isActive).toBe(false);
    });
  });

  describe('deleteUser', () => {
    it('should prevent admin from deactivating self', async () => {
      await expect(service.deleteUser(99, 99)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('should block deactivating an account with an active queue entry', async () => {
      prisma.user.findUnique.mockResolvedValue({
        id: 10,
        fullName: 'Queued Patient',
        email: 'queued@dlsud.edu.ph',
        isActive: true,
      });
      prisma.queueEntry.count.mockResolvedValue(1);

      await expect(service.deleteUser(99, 10)).rejects.toThrow(
        ConflictException,
      );
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('should soft delete user by setting isActive to false', async () => {
      prisma.user.findUnique.mockResolvedValue({
        id: 10,
        fullName: 'Target User',
        isActive: true,
      });
      prisma.user.update.mockResolvedValue({
        id: 10,
        fullName: 'Target User',
        isActive: false,
      });

      const res = (await service.deleteUser(99, 10)) as {
        message: string;
        user: { isActive: boolean };
      };
      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: 10 },
        data: { isActive: false },
        select: { id: true, fullName: true, email: true, isActive: true },
      });
      expect(res.message).toContain('deactivated');
    });
  });
});
