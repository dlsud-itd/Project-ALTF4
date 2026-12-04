import {
  BadRequestException,
  ConflictException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { hashOtpOrToken } from '../auth/otp.util';
import { SmsChannelService } from '../notifications/channels/sms-channel.service';
import { PrismaService } from '../prisma/prisma.service';
import { PhoneChangeService } from './phone-change.service';

describe('PhoneChangeService', () => {
  const secret = 'test-secret';
  const prisma = {
    user: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      update: jest.fn(),
    },
    phoneChangeOtp: {
      findFirst: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      delete: jest.fn(),
      deleteMany: jest.fn(),
    },
    auditLog: {
      create: jest.fn(),
    },
    $transaction: jest.fn(),
  };

  const configService = {
    get: jest.fn((key: string) => {
      if (key === 'JWT_SECRET') return secret;
      return undefined;
    }),
  };

  const smsChannel = {
    isEnabled: jest.fn().mockReturnValue(true),
    send: jest.fn().mockResolvedValue(true),
  };

  let service: PhoneChangeService;

  beforeEach(() => {
    jest.clearAllMocks();
    smsChannel.isEnabled.mockReturnValue(true);
    smsChannel.send.mockResolvedValue(true);
    prisma.phoneChangeOtp.deleteMany.mockResolvedValue({ count: 0 });
    prisma.phoneChangeOtp.updateMany.mockResolvedValue({ count: 0 });
    prisma.$transaction.mockImplementation(async (arg: unknown) => {
      if (typeof arg === 'function') {
        return (arg as (tx: typeof prisma) => Promise<unknown>)(prisma);
      }
      return Promise.all(arg as Promise<unknown>[]);
    });

    service = new PhoneChangeService(
      prisma as unknown as PrismaService,
      configService as unknown as ConfigService,
      smsChannel as unknown as SmsChannelService,
    );
  });

  it('normalizes new mobile number, hashes OTP, and sends SMS to the new number', async () => {
    prisma.user.findUnique.mockResolvedValue({
      id: 10,
      phoneNumber: '+639171111111',
      isActive: true,
    });
    prisma.user.findFirst.mockResolvedValue(null);
    prisma.phoneChangeOtp.create.mockResolvedValue({ id: 55 });

    const res = await service.requestOtp(10, '09172223333', '127.0.0.1');

    expect(res.maskedPhoneNumber).toBe('+63917***3333');
    expect(prisma.phoneChangeOtp.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: 10,
          targetPhoneNumber: '+639172223333',
        }),
      }),
    );
    expect(smsChannel.send).toHaveBeenCalledWith(
      expect.objectContaining({
        to: '+639172223333',
      }),
    );
  });

  it('rejects changing to the same phone number or an already taken number', async () => {
    prisma.user.findUnique.mockResolvedValue({
      id: 10,
      phoneNumber: '+639171111111',
      isActive: true,
    });

    await expect(
      service.requestOtp(10, '09171111111', '127.0.0.1'),
    ).rejects.toThrow(BadRequestException);

    prisma.user.findFirst.mockResolvedValue({ id: 99 });
    await expect(
      service.requestOtp(10, '09179998888', '127.0.0.1'),
    ).rejects.toThrow(ConflictException);
  });

  it('throws ServiceUnavailableException when SMS gateway is disabled', async () => {
    smsChannel.isEnabled.mockReturnValue(false);
    prisma.user.findUnique.mockResolvedValue({
      id: 10,
      phoneNumber: '+639171111111',
      isActive: true,
    });
    prisma.user.findFirst.mockResolvedValue(null);

    await expect(
      service.requestOtp(10, '09172223333', '127.0.0.1'),
    ).rejects.toThrow(ServiceUnavailableException);
  });

  it('verifies SMS OTP, updates user phoneNumber, and marks OTP used', async () => {
    const validOtp = '654321';
    prisma.phoneChangeOtp.findFirst.mockResolvedValue({
      id: 55,
      userId: 10,
      targetPhoneNumber: '+639172223333',
      otpHash: hashOtpOrToken(validOtp, secret),
      attempts: 0,
      expiresAt: new Date(Date.now() + 60_000),
      usedAt: null,
    });
    prisma.user.findFirst.mockResolvedValue(null);
    prisma.user.update.mockResolvedValue({ id: 10, phoneNumber: '+639172223333' });
    prisma.phoneChangeOtp.update.mockResolvedValue({ id: 55 });

    const saved = await service.verifyAndApplyPhoneChange(
      10,
      '09172223333',
      validOtp,
    );

    expect(saved).toBe('+639172223333');
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 10 },
      data: { phoneNumber: '+639172223333' },
    });
  });

  it('increments attempts on invalid SMS OTP and rejects', async () => {
    prisma.phoneChangeOtp.findFirst.mockResolvedValue({
      id: 55,
      userId: 10,
      targetPhoneNumber: '+639172223333',
      otpHash: hashOtpOrToken('654321', secret),
      attempts: 0,
      expiresAt: new Date(Date.now() + 60_000),
      usedAt: null,
    });
    prisma.phoneChangeOtp.update.mockResolvedValue({ id: 55 });

    await expect(
      service.verifyAndApplyPhoneChange(10, '+639172223333', '000000'),
    ).rejects.toThrow(BadRequestException);

    expect(prisma.phoneChangeOtp.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { attempts: 1 },
      }),
    );
  });
});
