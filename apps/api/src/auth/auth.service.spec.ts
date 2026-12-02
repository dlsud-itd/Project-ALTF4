import { ConflictException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { AccessRole, ClinicAffiliation, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuthService } from './auth.service';
import { EmailVerificationService } from './email-verification.service';
import { OtpDeliveryChannel } from './otp-delivery.util';

describe('AuthService', () => {
  let service: AuthService;
  let prisma: {
    user: {
      findUnique: jest.Mock;
      findFirst: jest.Mock;
      create: jest.Mock;
    };
  };
  let emailVerificationService: {
    sendInitialVerification: jest.Mock;
  };

  beforeEach(() => {
    prisma = {
      user: {
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        create: jest.fn(),
      },
    };
    emailVerificationService = {
      sendInitialVerification: jest.fn().mockResolvedValue(undefined),
    };
    service = new AuthService(
      prisma as unknown as PrismaService,
      { sign: jest.fn().mockReturnValue('jwt-token') } as unknown as JwtService,
      emailVerificationService as unknown as EmailVerificationService,
    );
  });

  const baseDto = {
    fullName: 'Juan Dela Cruz',
    email: 'juan@dlsud.edu.ph',
    phoneNumber: '+639171234567',
    password: 'Password123!',
    affiliation: ClinicAffiliation.STUDENT,
    verificationChannel: OtpDeliveryChannel.SMS,
  };

  it('rejects registration when the email is already registered', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 1 });

    await expect(service.register(baseDto)).rejects.toThrow(
      new ConflictException('Email is already registered'),
    );
    expect(prisma.user.findFirst).not.toHaveBeenCalled();
    expect(prisma.user.create).not.toHaveBeenCalled();
  });

  it('rejects registration when the phone number is already in use', async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.user.findFirst.mockResolvedValue({ id: 7 });

    await expect(service.register(baseDto)).rejects.toThrow(
      new ConflictException('Phone number is already registered'),
    );
    expect(prisma.user.findFirst).toHaveBeenCalledWith({
      where: {
        phoneNumber: {
          in: expect.arrayContaining([
            '+639171234567',
            '09171234567',
            '639171234567',
          ]),
        },
      },
      select: { id: true },
    });
    expect(prisma.user.create).not.toHaveBeenCalled();
  });

  it('maps Prisma P2002 phone constraint errors to ConflictException', async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.user.findFirst.mockResolvedValue(null);
    prisma.user.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: '6.0.0',
        meta: { target: ['phone_number'] },
      }),
    );

    await expect(service.register(baseDto)).rejects.toThrow(
      new ConflictException('Phone number is already registered'),
    );
  });

  it('creates an unverified patient and triggers verification when email and phone are unique', async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.user.findFirst.mockResolvedValue(null);
    prisma.user.create.mockResolvedValue({
      id: 10,
      email: baseDto.email,
      fullName: baseDto.fullName,
      phoneNumber: baseDto.phoneNumber,
    });

    const result = await service.register(baseDto);

    expect(prisma.user.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          email: baseDto.email,
          phoneNumber: baseDto.phoneNumber,
          role: AccessRole.PATIENT,
          emailVerified: false,
        }),
      }),
    );
    expect(emailVerificationService.sendInitialVerification).toHaveBeenCalledWith(
      expect.objectContaining({ id: 10, phoneNumber: '+639171234567' }),
      OtpDeliveryChannel.SMS,
    );
    expect(result.requiresEmailVerification).toBe(true);
  });
});
