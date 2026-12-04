import { BadRequestException, HttpException, HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EmailVerificationService } from './email-verification.service';
import { OtpDeliveryChannel } from './otp-delivery.util';
import { EmailChannelService } from '../notifications/channels/email-channel.service';
import { SmsChannelService } from '../notifications/channels/sms-channel.service';
import { PrismaService } from '../prisma/prisma.service';
import { hashOtpOrToken } from './otp.util';

describe('EmailVerificationService', () => {
  const secret = 'unit-test-secret';

  let mockPrisma: {
    user: {
      findUnique: jest.Mock;
      update: jest.Mock;
    };
    emailVerificationOtp: {
      deleteMany: jest.Mock;
      updateMany: jest.Mock;
      create: jest.Mock;
      findFirst: jest.Mock;
      update: jest.Mock;
    };
    $transaction: jest.Mock;
  };

  let mockConfig: ConfigService;
  let mockEmailChannel: { send: jest.Mock };
  let mockSmsChannel: { isEnabled: jest.Mock; send: jest.Mock };
  let service: EmailVerificationService;

  beforeEach(() => {
    mockPrisma = {
      user: {
        findUnique: jest.fn(),
        update: jest.fn().mockResolvedValue({}),
      },
      emailVerificationOtp: {
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        create: jest.fn().mockResolvedValue({ id: 1 }),
        findFirst: jest.fn(),
        update: jest.fn().mockResolvedValue({}),
      },
      $transaction: jest.fn(async (arg: unknown) => {
        if (typeof arg === 'function') {
          return (arg as (tx: typeof mockPrisma) => Promise<unknown>)(
            mockPrisma,
          );
        }
        return Promise.all(arg as Promise<unknown>[]);
      }),
    };

    mockConfig = {
      get: jest.fn((key: string) =>
        key === 'PASSWORD_RESET_OTP_SECRET' ? secret : undefined,
      ),
    } as unknown as ConfigService;

    mockEmailChannel = {
      send: jest.fn().mockResolvedValue(true),
    };

    mockSmsChannel = {
      isEnabled: jest.fn().mockReturnValue(true),
      send: jest.fn().mockResolvedValue(true),
    };

    service = new EmailVerificationService(
      mockPrisma as unknown as PrismaService,
      mockConfig,
      mockEmailChannel as unknown as EmailChannelService,
      mockSmsChannel as unknown as SmsChannelService,
    );
  });

  it('sends initial verification email on registration', async () => {
    const sent = await service.sendInitialVerification({
      id: 7,
      email: 'student@gmail.com',
      fullName: 'Juan Dela Cruz',
    });

    expect(sent).toBe(true);
    expect(mockPrisma.emailVerificationOtp.create).toHaveBeenCalledTimes(1);
    expect(mockEmailChannel.send).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'student@gmail.com',
        title: 'Verify Your ClinicQueue Email',
      }),
    );
  });

  it('enforces resend cooldown on repeated resendVerification calls', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(null);
    await service.resendVerification('student@dlsud.edu.ph', '127.0.0.1');

    try {
      await service.resendVerification('student@dlsud.edu.ph', '127.0.0.1');
      fail('Expected HttpException');
    } catch (err) {
      expect(err).toBeInstanceOf(HttpException);
      expect((err as HttpException).getStatus()).toBe(
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  });

  it('verifies valid OTP and marks user emailVerified=true', async () => {
    mockPrisma.user.findUnique.mockResolvedValue({
      id: 7,
      isActive: true,
      emailVerified: false,
    });
    mockPrisma.emailVerificationOtp.findFirst.mockResolvedValue({
      id: 12,
      userId: 7,
      otpHash: hashOtpOrToken('123456', secret),
      attempts: 0,
      expiresAt: new Date(Date.now() + 60_000),
      usedAt: null,
    });

    const res = await service.verifyEmail('student@gmail.com', '123456');

    expect(res.message).toContain('Email verified successfully');
    expect(mockPrisma.user.update).toHaveBeenCalledWith({
      where: { id: 7 },
      data: { emailVerified: true },
    });
  });

  it('rejects invalid OTP and increments attempts', async () => {
    mockPrisma.user.findUnique.mockResolvedValue({
      id: 7,
      isActive: true,
      emailVerified: false,
    });
    mockPrisma.emailVerificationOtp.findFirst.mockResolvedValue({
      id: 12,
      userId: 7,
      otpHash: hashOtpOrToken('654321', secret),
      attempts: 0,
      expiresAt: new Date(Date.now() + 60_000),
      usedAt: null,
    });

    await expect(
      service.verifyEmail('student@gmail.com', '000000'),
    ).rejects.toThrow(BadRequestException);

    expect(mockPrisma.emailVerificationOtp.update).toHaveBeenCalledWith({
      where: { id: 12 },
      data: { attempts: 1 },
    });
  });

  it('sends initial verification OTP via SMS when SMS channel is chosen', async () => {
    const sent = await service.sendInitialVerification(
      {
        id: 7,
        email: 'student@dlsud.edu.ph',
        fullName: 'Juan Dela Cruz',
        phoneNumber: '+639171234567',
      },
      OtpDeliveryChannel.SMS,
    );

    expect(sent).toBe(true);
    expect(mockEmailChannel.send).not.toHaveBeenCalled();
    expect(mockSmsChannel.send).toHaveBeenCalledWith(
      expect.objectContaining({
        to: '+639171234567',
        title: 'Account Verification Code',
      }),
    );
  });

  it('resends verification OTP via SMS when channel is SMS', async () => {
    mockPrisma.user.findUnique.mockResolvedValue({
      id: 7,
      email: 'student@dlsud.edu.ph',
      fullName: 'Juan Dela Cruz',
      phoneNumber: '+639171234567',
      isActive: true,
      emailVerified: false,
    });

    const res = await service.resendVerification(
      'student@dlsud.edu.ph',
      '127.0.0.1',
      OtpDeliveryChannel.SMS,
    );

    expect(res.message).toContain('SMS verification code');
    expect(mockEmailChannel.send).not.toHaveBeenCalled();
    expect(mockSmsChannel.send).toHaveBeenCalledWith(
      expect.objectContaining({ to: '+639171234567' }),
    );
  });
});
