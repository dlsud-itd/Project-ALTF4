import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  EMAIL_VERIFICATION_MAX_ATTEMPTS,
  EMAIL_VERIFICATION_MAX_REQUESTS_PER_EMAIL,
  EMAIL_VERIFICATION_MAX_REQUESTS_PER_IP,
  EMAIL_VERIFICATION_OTP_EXPIRY_MINUTES,
  EMAIL_VERIFICATION_RATE_LIMIT_WINDOW_MS,
  EMAIL_VERIFICATION_RESEND_COOLDOWN_SECONDS,
  MILLISECONDS_PER_MINUTE,
  MILLISECONDS_PER_SECOND,
} from '../common/clinic.constants';
import { successResponse } from '../common/api-response';
import { EmailChannelService } from '../notifications/channels/email-channel.service';
import { SmsChannelService } from '../notifications/channels/sms-channel.service';
import {
  buildEmailVerificationOtpEmail,
  buildEmailVerificationOtpSms,
} from '../notifications/notification-events';
import { PrismaService } from '../prisma/prisma.service';
import { deliverOtpCode, OtpDeliveryChannel } from './otp-delivery.util';
import {
  generateNumericOtp,
  hashOtpOrToken,
  verifyOtpOrTokenHash,
} from './otp.util';

const GENERIC_RESEND_MESSAGE =
  'If this email is registered and unverified, a verification code has been sent.';
const GENERIC_SMS_RESEND_MESSAGE =
  'If this account is registered and unverified, an SMS verification code has been sent.';

@Injectable()
export class EmailVerificationService {
  private readonly logger = new Logger(EmailVerificationService.name);
  private readonly otpSecret: string;

  private readonly emailRequestTimestamps = new Map<string, number[]>();
  private readonly ipRequestTimestamps = new Map<string, number[]>();
  private readonly emailCooldownUntil = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    private readonly emailChannel: EmailChannelService,
    @Optional() private readonly smsChannel?: SmsChannelService,
  ) {
    this.otpSecret =
      this.configService.get<string>('PASSWORD_RESET_OTP_SECRET')?.trim() ||
      this.configService.get<string>('JWT_SECRET')?.trim() ||
      'clinicqueue-dev-secret-key-change-in-production';
  }

  async sendInitialVerification(
    user: {
      id: number;
      email: string;
      fullName: string;
      phoneNumber?: string | null;
    },
    channel: OtpDeliveryChannel = OtpDeliveryChannel.EMAIL,
  ): Promise<boolean> {
    await this.cleanupExpiredRecords();

    const nowMs = Date.now();
    const emailKey = hashOtpOrToken(
      user.email.trim().toLowerCase(),
      this.otpSecret,
    );
    this.emailCooldownUntil.set(
      emailKey,
      nowMs +
        EMAIL_VERIFICATION_RESEND_COOLDOWN_SECONDS * MILLISECONDS_PER_SECOND,
    );

    return this.createAndSendOtp(user, nowMs, channel);
  }

  async resendVerification(
    rawEmail: string,
    clientIp: string,
    channel: OtpDeliveryChannel = OtpDeliveryChannel.EMAIL,
  ) {
    await this.cleanupExpiredRecords();

    const normalizedEmail = rawEmail.trim().toLowerCase();
    const emailKey = hashOtpOrToken(normalizedEmail, this.otpSecret);
    const ipKey = hashOtpOrToken(clientIp || 'unknown', this.otpSecret);
    const nowMs = Date.now();

    this.enforceResendCooldown(emailKey, nowMs);
    this.enforceSlidingWindowLimit(
      this.ipRequestTimestamps,
      ipKey,
      EMAIL_VERIFICATION_MAX_REQUESTS_PER_IP,
      nowMs,
      'Too many verification requests. Please try again later.',
    );
    this.enforceSlidingWindowLimit(
      this.emailRequestTimestamps,
      emailKey,
      EMAIL_VERIFICATION_MAX_REQUESTS_PER_EMAIL,
      nowMs,
      'Too many verification requests for this email. Please try again later.',
    );

    this.recordRequestTimestamp(this.ipRequestTimestamps, ipKey, nowMs);
    this.recordRequestTimestamp(this.emailRequestTimestamps, emailKey, nowMs);
    this.emailCooldownUntil.set(
      emailKey,
      nowMs +
        EMAIL_VERIFICATION_RESEND_COOLDOWN_SECONDS * MILLISECONDS_PER_SECOND,
    );

    const genericMessage =
      channel === OtpDeliveryChannel.SMS
        ? GENERIC_SMS_RESEND_MESSAGE
        : GENERIC_RESEND_MESSAGE;

    const user = await this.prisma.user.findUnique({
      where: { email: normalizedEmail },
      select: {
        id: true,
        email: true,
        fullName: true,
        phoneNumber: true,
        isActive: true,
        emailVerified: true,
      },
    });

    if (!user || !user.isActive || user.emailVerified) {
      return successResponse(genericMessage, {
        cooldownSeconds: EMAIL_VERIFICATION_RESEND_COOLDOWN_SECONDS,
      });
    }

    const sent = await this.createAndSendOtp(user, nowMs, channel);
    if (!sent) {
      this.emailCooldownUntil.delete(emailKey);
    }

    return successResponse(genericMessage, {
      cooldownSeconds: EMAIL_VERIFICATION_RESEND_COOLDOWN_SECONDS,
    });
  }

  async verifyEmail(rawEmail: string, otp: string) {
    await this.cleanupExpiredRecords();

    const normalizedEmail = rawEmail.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({
      where: { email: normalizedEmail },
      select: {
        id: true,
        isActive: true,
        emailVerified: true,
      },
    });

    if (!user || !user.isActive) {
      throw new BadRequestException('Invalid or expired verification code.');
    }

    if (user.emailVerified) {
      return successResponse(
        'Email is already verified. You can sign in now.',
        {},
      );
    }

    const now = new Date();
    const activeOtp = await this.prisma.emailVerificationOtp.findFirst({
      where: {
        userId: user.id,
        usedAt: null,
        expiresAt: { gt: now },
      },
      orderBy: { createdAt: 'desc' },
    });

    if (!activeOtp) {
      throw new BadRequestException('Invalid or expired verification code.');
    }

    if (activeOtp.attempts >= EMAIL_VERIFICATION_MAX_ATTEMPTS) {
      await this.prisma.emailVerificationOtp.update({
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
      const exhausted = nextAttempts >= EMAIL_VERIFICATION_MAX_ATTEMPTS;
      await this.prisma.emailVerificationOtp.update({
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

    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: user.id },
        data: { emailVerified: true },
      }),
      this.prisma.emailVerificationOtp.update({
        where: { id: activeOtp.id },
        data: { usedAt: now },
      }),
      this.prisma.emailVerificationOtp.updateMany({
        where: { userId: user.id, usedAt: null },
        data: { usedAt: now },
      }),
    ]);

    return successResponse(
      'Email verified successfully. You can now sign in.',
      {},
    );
  }

  private async createAndSendOtp(
    user: {
      id: number;
      email: string;
      fullName: string;
      phoneNumber?: string | null;
    },
    nowMs: number,
    channel: OtpDeliveryChannel = OtpDeliveryChannel.EMAIL,
  ): Promise<boolean> {
    const now = new Date(nowMs);
    const expiresAt = new Date(
      nowMs + EMAIL_VERIFICATION_OTP_EXPIRY_MINUTES * MILLISECONDS_PER_MINUTE,
    );
    const otpCode = generateNumericOtp();
    const otpHash = hashOtpOrToken(otpCode, this.otpSecret);

    await this.prisma.$transaction(async (tx) => {
      await tx.emailVerificationOtp.updateMany({
        where: { userId: user.id, usedAt: null },
        data: { usedAt: now },
      });

      await tx.emailVerificationOtp.create({
        data: {
          userId: user.id,
          otpHash,
          expiresAt,
        },
      });
    });

    const emailTemplate = buildEmailVerificationOtpEmail(
      otpCode,
      EMAIL_VERIFICATION_OTP_EXPIRY_MINUTES,
    );
    const smsTemplate = buildEmailVerificationOtpSms(
      otpCode,
      EMAIL_VERIFICATION_OTP_EXPIRY_MINUTES,
    );

    try {
      const sent = await deliverOtpCode({
        channel,
        emailChannel: this.emailChannel,
        smsChannel: this.smsChannel,
        recipient: user,
        emailTemplate,
        smsTemplate,
      });

      if (!sent) {
        this.logger.warn(
          `Verification ${channel} code was not delivered for userId=${user.id}.`,
        );
      }
      return sent;
    } catch {
      this.logger.warn(
        `Verification ${channel} delivery threw an error for userId=${user.id}.`,
      );
      return false;
    }
  }

  private async cleanupExpiredRecords(): Promise<void> {
    await this.prisma.emailVerificationOtp.deleteMany({
      where: { expiresAt: { lte: new Date() } },
    });
  }

  private enforceResendCooldown(emailKey: string, nowMs: number): void {
    const cooldownUntil = this.emailCooldownUntil.get(emailKey);
    if (cooldownUntil && cooldownUntil > nowMs) {
      const remainingSeconds = Math.ceil(
        (cooldownUntil - nowMs) / MILLISECONDS_PER_SECOND,
      );
      throw new HttpException(
        `Please wait ${remainingSeconds} seconds before requesting another verification email.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  private enforceSlidingWindowLimit(
    store: Map<string, number[]>,
    key: string,
    maxRequests: number,
    nowMs: number,
    message: string,
  ): void {
    const windowStart = nowMs - EMAIL_VERIFICATION_RATE_LIMIT_WINDOW_MS;
    const recent = (store.get(key) ?? []).filter((ts) => ts > windowStart);
    store.set(key, recent);

    if (recent.length >= maxRequests) {
      throw new HttpException(message, HttpStatus.TOO_MANY_REQUESTS);
    }
  }

  private recordRequestTimestamp(
    store: Map<string, number[]>,
    key: string,
    nowMs: number,
  ): void {
    const windowStart = nowMs - EMAIL_VERIFICATION_RATE_LIMIT_WINDOW_MS;
    const recent = (store.get(key) ?? []).filter((ts) => ts > windowStart);
    recent.push(nowMs);
    store.set(key, recent);
  }
}
