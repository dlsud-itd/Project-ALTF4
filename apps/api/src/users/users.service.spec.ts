import { BadRequestException, NotFoundException } from '@nestjs/common';
import { AccessRole, ClinicAffiliation } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { UsersService } from './users.service';

describe('UsersService', () => {
  const prisma = {
    user: {
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    auditLog: {
      create: jest.fn(),
    },
  };

  let service: UsersService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new UsersService(prisma as unknown as PrismaService);
  });

  it('returns user profile including read-only affiliation and notification preferences', async () => {
    prisma.user.findUnique.mockResolvedValue({
      id: 7,
      fullName: 'Juan Dela Cruz',
      email: 'juan@dlsud.edu.ph',
      phoneNumber: '+639171234567',
      affiliation: ClinicAffiliation.STUDENT,
      role: AccessRole.PATIENT,
      isActive: true,
      inAppNotificationsEnabled: true,
      externalNotificationsEnabled: false,
    });

    const profile = await service.findById(7);

    expect(profile).toMatchObject({
      id: 7,
      fullName: 'Juan Dela Cruz',
      affiliation: 'student',
      role: 'patient',
      inAppNotificationsEnabled: true,
      externalNotificationsEnabled: false,
    });
  });

  it('throws NotFoundException when user does not exist', async () => {
    prisma.user.findUnique.mockResolvedValue(null);

    await expect(service.findById(404)).rejects.toThrow(NotFoundException);
  });

  it('updates display name, trims whitespace, and records audit log', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 7, fullName: 'Juan Old' });
    prisma.user.update.mockResolvedValue({
      id: 7,
      fullName: 'Juan Updated',
      email: 'juan@dlsud.edu.ph',
      phoneNumber: '+639171234567',
      affiliation: ClinicAffiliation.STUDENT,
      role: AccessRole.PATIENT,
      isActive: true,
      inAppNotificationsEnabled: true,
      externalNotificationsEnabled: true,
    });
    prisma.auditLog.create.mockResolvedValue({ id: 1 });

    const res = await service.updateProfile(7, { fullName: '  Juan Updated  ' });

    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 7 },
        data: { fullName: 'Juan Updated' },
      }),
    );
    expect(prisma.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          actorId: 7,
          action: 'USER_PROFILE_UPDATED',
          oldValues: { fullName: 'Juan Old' },
          newValues: { fullName: 'Juan Updated' },
        }),
      }),
    );
    expect(res.fullName).toBe('Juan Updated');
  });

  it('rejects empty whitespace display name', async () => {
    await expect(
      service.updateProfile(7, { fullName: '   ' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('updates notification preferences and rejects empty payload', async () => {
    await expect(service.updatePreferences(7, {})).rejects.toThrow(
      BadRequestException,
    );

    prisma.user.findUnique.mockResolvedValue({ id: 7 });
    prisma.user.update.mockResolvedValue({
      id: 7,
      fullName: 'Juan Dela Cruz',
      email: 'juan@dlsud.edu.ph',
      phoneNumber: '+639171234567',
      affiliation: ClinicAffiliation.STUDENT,
      role: AccessRole.PATIENT,
      isActive: true,
      inAppNotificationsEnabled: false,
      externalNotificationsEnabled: true,
    });

    const updated = await service.updatePreferences(7, {
      inAppNotificationsEnabled: false,
    });
    expect(updated.inAppNotificationsEnabled).toBe(false);
    expect(updated.externalNotificationsEnabled).toBe(true);
  });
});
