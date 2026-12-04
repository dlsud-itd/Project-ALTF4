import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NotificationType } from '@prisma/client';
import {
  MILLISECONDS_PER_MINUTE,
  MILLISECONDS_PER_SECOND,
  PASSWORD_RESET_DEFAULT_EXPIRY_MINUTES,
  PASSWORD_RESET_DEFAULT_MAX_ATTEMPTS,
  PASSWORD_RESET_DEFAULT_RESEND_COOLDOWN_SECONDS,
  PASSWORD_RESET_MAX_REQUESTS_PER_EMAIL,
  PASSWORD_RESET_MAX_REQUESTS_PER_IP,
  PASSWORD_RESET_RATE_LIMIT_WINDOW_MS,
} from '../common/clinic.constants';
import {
  getPhPhoneLookupVariants,
  isValidPhMobile,
  maskPhoneNumber,
  normalizePhMobile,
} from '../common/phone-number.util';
import {
  generateNumericOtp,
  hashOtpOrToken,
  verifyOtpOrTokenHash,
} from '../auth/otp.util';
import { SmsChannelService } from '../notifications/channels/sms-channel.service';
import { buildPhoneChangeOtpSms } from '../notifications/notification-events';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class PhoneChangeService {
  private readonly logger = new Logger(PhoneChangeService.name);
  private readonly otpExpiryMinutes: number;
  private readonly maxAttempts: number;
  private readonly resendCooldownSeconds: number;
  private readonly otpSecret: string;

  private readonly userRequestTimestamps = new Map<number, number[]>();
  private readonly ipRequestTimestamps = new Map<string, number[]>();
  private readonly userCooldownUntil = new Map<number, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    @Optional() private readonly smsChannel?: SmsChannelService,
  ) {
    this.otpExpiryMinutes = this.parsePositiveInt(
      this.configService.get<string>('PASSWORD_RESET_OTP_EXPIRY_MINUTES'),
      PASSWORD_RESET_DEFAULT_EXPIRY_MINUTES,
    );
    this.maxAttempts = this.parsePositiveInt(
      this.configService.get<string>('PASSWORD_RESET_MAX_ATTEMPTS'),
      PASSWORD_RESET_DEFAULT_MAX_ATTEMPTS,
    );
    this.resendCooldownSeconds = this.parsePositiveInt(
      this.configService.get<string>('PASSWORD_RESET_RESEND_COOLDOWN_SECONDS'),
      PASSWORD_RESET_DEFAULT_RESEND_COOLDOWN_SECONDS,
    );
    this.otpSecret =
      this.configService.get<string>('PASSWORD_RESET_OTP_SECRET')?.trim() ||
      this.configService.get<string>('JWT_SECRET')?.trim() ||
      'clinicqueue-dev-secret-key-change-in-production';
  }

  async requestOtp(userId: number, rawNewPhone: string, clientIp: string) {
    await this.cleanupExpiredRecords();

    const normalizedNewPhone = normalizePhMobile(rawNewPhone);
    if (
      typeof normalizedNewPhone !== 'string' ||
      !isValidPhMobile(normalizedNewPhone)
    ) {
      throw new BadRequestException(
        'Please provide a valid Philippine mobile number.',
      );
    }

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, phoneNumber: true, isActive: true },
    });
    if (!user || !user.isActive) {
      throw new NotFoundException('User not found');
    }

    const currentNormalized = normalizePhMobile(user.phoneNumber);
    if (
      typeof currentNormalized === 'string' &&
      currentNormalized === normalizedNewPhone
    ) {
      throw new BadRequestException(
        'The new phone number must be different from your current number.',
      );
    }

    await this.assertPhoneAvailable(userId, normalizedNewPhone);

    const nowMs = Date.now();
    this.enforceCooldown(userId, nowMs);

    const ipKey = hashOtpOrToken(clientIp || 'unknown', this.otpSecret);
    this.enforceSlidingWindowLimit(
      this.ipRequestTimestamps,
      ipKey,
      PASSWORD_RESET_MAX_REQUESTS_PER_IP,
      nowMs,
      'Too many SMS verification requests. Please try again later.',
    );
    this.enforceSlidingWindowLimit(
      this.userRequestTimestamps,
      userId,
      PASSWORD_RESET_MAX_REQUESTS_PER_EMAIL,
      nowMs,
      'Too many SMS verification requests for your account. Please try again later.',
    );

    if (!this.smsChannel?.isEnabled()) {
      this.logger.warn(
        'Phone change SMS skipped: SmsChannelService is disabled.',
      );
      throw new ServiceUnavailableException(
        'SMS verification is currently unavailable. Please contact clinic support or try again later.',
      );
    }

    this.recordRequestTimestamp(this.ipRequestTimestamps, ipKey, nowMs);
    this.recordRequestTimestamp(this.userRequestTimestamps, userId, nowMs);
    this.userCooldownUntil.set(
      userId,
      nowMs + this.resendCooldownSeconds * MILLISECONDS_PER_SECOND,
    );

    const now = new Date(nowMs);
    const expiresAt = new Date(
      nowMs + this.otpExpiryMinutes * MILLISECONDS_PER_MINUTE,
    );
    const otpCode = generateNumericOtp();
    const otpHash = hashOtpOrToken(otpCode, this.otpSecret);

    const createdRecord = await this.prisma.$transaction(async (tx) => {
      await tx.phoneChangeOtp.updateMany({
        where: { userId, usedAt: null },
        data: { usedAt: now },
      });

      return tx.phoneChangeOtp.create({
        data: {
          userId,
          targetPhoneNumber: normalizedNewPhone,
          otpHash,
          expiresAt,
        },
        select: { id: true },
      });
    });

    const smsTemplate = buildPhoneChangeOtpSms(otpCode, this.otpExpiryMinutes);
    const sent = await this.smsChannel.send({
      to: normalizedNewPhone,
      type: NotificationType.GENERAL,
      title: smsTemplate.title,
      message: smsTemplate.message,
    });

    if (!sent) {
      await this.prisma.phoneChangeOtp.delete({
        where: { id: createdRecord.id },
      });
      this.userCooldownUntil.delete(userId);
      throw new ServiceUnavailableException(
        'Unable to send SMS verification code right now. Please try again.',
      );
    }

    return {
      message: `A 6-digit SMS verification code was sent to ${maskPhoneNumber(normalizedNewPhone)}.`,
      cooldownSeconds: this.resendCooldownSeconds,
      maskedPhoneNumber: maskPhoneNumber(normalizedNewPhone),
    };
  }

  async verifyAndApplyPhoneChange(
    userId: number,
    rawNewPhone: string,
    otp: string,
  ): Promise<string> {
    await this.cleanupExpiredRecords();

    const normalizedNewPhone = normalizePhMobile(rawNewPhone);
    if (
      typeof normalizedNewPhone !== 'string' ||
      !isValidPhMobile(normalizedNewPhone)
    ) {
      throw new BadRequestException(
        'Please provide a valid Philippine mobile number.',
      );
    }

    const now = new Date();
    const activeOtp = await this.prisma.phoneChangeOtp.findFirst({
      where: {
        userId,
        targetPhoneNumber: normalizedNewPhone,
        usedAt: null,
        expiresAt: { gt: now },
      },
      orderBy: { createdAt: 'desc' },
    });

    if (!activeOtp) {
      throw new BadRequestException('Invalid or expired verification code.');
    }

    if (activeOtp.attempts >= this.maxAttempts) {
      await this.prisma.phoneChangeOtp.update({
        where: { id: activeOtp.id },
        data: { usedAt: now },
      });
      throw new BadRequestException(
        'Too many invalid attempts. Please request a new verification code.',
      );
    }

    const isMatch = verifyOtpOrTokenHash(
      otp,
      activeOtp.otpHash,
      this.otpSecret,
    );

    if (!isMatch) {
      const nextAttempts = activeOtp.attempts + 1;
      const exhausted = nextAttempts >= this.maxAttempts;
      await this.prisma.phoneChangeOtp.update({
        where: { id: activeOtp.id },
        data: {
          attempts: nextAttempts,
          ...(exhausted ? { usedAt: now } : {}),
        },
      });

      if (exhausted) {
        throw new BadRequestException(
          'Too many invalid attempts. Please request a new verification code.',
        );
      }

      throw new BadRequestException('Invalid or expired verification code.');
    }

    await this.assertPhoneAvailable(userId, normalizedNewPhone);

    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: userId },
        data: { phoneNumber: normalizedNewPhone },
      }),
      this.prisma.phoneChangeOtp.update({
        where: { id: activeOtp.id },
        data: { usedAt: now },
      }),
      this.prisma.phoneChangeOtp.updateMany({
        where: { userId, usedAt: null },
        data: { usedAt: now },
      }),
    ]);

    try {
      await this.prisma.auditLog.create({
        data: {
          actorId: userId,
          action: 'USER_PHONE_UPDATED',
          entityTable: 'app_user',
          entityId: userId,
          description: 'User updated phone number after SMS OTP verification',
          newValues: { phoneNumber: maskPhoneNumber(normalizedNewPhone) },
        },
      });
    } catch {
      // Non-blocking audit log
    }

    return normalizedNewPhone;
  }

  private async assertPhoneAvailable(userId: number, normalizedPhone: string) {
    const phoneVariants = getPhPhoneLookupVariants(normalizedPhone);
    if (phoneVariants.length === 0 || !this.prisma.user.findFirst) {
      return;
    }

    const existingByPhone = await this.prisma.user.findFirst({
      where: {
        id: { not: userId },
        phoneNumber: { in: phoneVariants },
      },
      select: { id: true },
    });

    if (existingByPhone) {
      throw new ConflictException('Phone number is already registered.');
    }
  }

  private async cleanupExpiredRecords(): Promise<void> {
    const now = new Date();
    await this.prisma.phoneChangeOtp.deleteMany({
      where: { expiresAt: { lte: now } },
    });
  }

  private enforceCooldown(userId: number, nowMs: number): void {
    const cooldownUntil = this.userCooldownUntil.get(userId);
    if (cooldownUntil && cooldownUntil > nowMs) {
      const remainingSeconds = Math.ceil(
        (cooldownUntil - nowMs) / MILLISECONDS_PER_SECOND,
      );
      throw new HttpException(
        `Please wait ${remainingSeconds} seconds before requesting another code.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  private enforceSlidingWindowLimit<Key>(
    buckets: Map<Key, number[]>,
    key: Key,
    maxRequests: number,
    nowMs: number,
    message: string,
  ): void {
    const windowStart = nowMs - PASSWORD_RESET_RATE_LIMIT_WINDOW_MS;
    const recent = (buckets.get(key) ?? []).filter((ts) => ts >= windowStart);
    if (recent.length > 0) {
      buckets.set(key, recent);
    } else {
      buckets.delete(key);
    }

    if (recent.length >= maxRequests) {
      throw new HttpException(message, HttpStatus.TOO_MANY_REQUESTS);
    }
  }

  private recordRequestTimestamp<Key>(
    buckets: Map<Key, number[]>,
    key: Key,
    nowMs: number,
  ): void {
    const windowStart = nowMs - PASSWORD_RESET_RATE_LIMIT_WINDOW_MS;
    const recent = (buckets.get(key) ?? []).filter((ts) => ts >= windowStart);
    recent.push(nowMs);
    buckets.set(key, recent);
  }

  private parsePositiveInt(
    raw: string | undefined,
    defaultValue: number,
  ): number {
    const parsed = Number(raw);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : defaultValue;
  }
}
