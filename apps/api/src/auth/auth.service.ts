import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Optional,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { AccessRole } from '@prisma/client';
import { successResponse } from '../common/api-response';
import { getPhPhoneLookupVariants } from '../common/phone-number.util';
import { EmailVerificationService } from './email-verification.service';
import { OtpDeliveryChannel } from './otp-delivery.util';
import { hashPassword, verifyPassword } from './password.util';
import { MAINTENANCE_MODE_MESSAGE } from '../system/maintenance.guard';
import { SystemService } from '../system/system.service';

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    @Optional()
    private readonly emailVerificationService?: EmailVerificationService,
    @Optional()
    private readonly systemService?: SystemService,
  ) {}

  issueAccessToken(user: {
    id: number;
    email: string;
    role: AccessRole;
  }): string {
    const payload = { sub: user.id, email: user.email, role: user.role };
    return this.jwtService.sign({ ...payload, jti: randomUUID() });
  }

  async register(dto: RegisterDto) {
    if (await this.systemService?.isMaintenanceMode()) {
      throw new ServiceUnavailableException({
        code: 'MAINTENANCE_MODE',
        message: MAINTENANCE_MODE_MESSAGE,
      });
    }
    const existing = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });

    if (existing) {
      throw new ConflictException('Email is already registered');
    }

    const phoneVariants = getPhPhoneLookupVariants(dto.phoneNumber);
    if (phoneVariants.length > 0 && this.prisma.user.findFirst) {
      const existingByPhone = await this.prisma.user.findFirst({
        where: { phoneNumber: { in: phoneVariants } },
        select: { id: true },
      });
      if (existingByPhone) {
        throw new ConflictException('Phone number is already registered');
      }
    }

    const passwordHash = await hashPassword(dto.password);

    let user: {
      id: number;
      email: string;
      fullName: string;
      phoneNumber: string | null;
    };
    try {
      user = await this.prisma.user.create({
        data: {
          fullName: dto.fullName,
          email: dto.email,
          phoneNumber: dto.phoneNumber,
          passwordHash,
          affiliation: dto.affiliation,
          role: AccessRole.PATIENT,
          isActive: true,
          emailVerified: false,
        },
        select: { id: true, email: true, fullName: true, phoneNumber: true },
      });
    } catch (error) {
      const target =
        error instanceof Prisma.PrismaClientKnownRequestError
          ? error.meta?.target
          : undefined;
      const emailConflict =
        (Array.isArray(target) && target.includes('email')) ||
        (typeof target === 'string' && target.toLowerCase().includes('email'));
      const phoneConflict =
        (Array.isArray(target) &&
          (target.includes('phoneNumber') || target.includes('phone_number'))) ||
        (typeof target === 'string' && target.toLowerCase().includes('phone'));
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002' &&
        emailConflict
      ) {
        throw new ConflictException('Email is already registered');
      }
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002' &&
        phoneConflict
      ) {
        throw new ConflictException('Phone number is already registered');
      }
      throw error;
    }

    const verificationChannel =
      dto.verificationChannel ?? OtpDeliveryChannel.EMAIL;
    if (this.emailVerificationService) {
      await this.emailVerificationService.sendInitialVerification(
        user,
        verificationChannel,
      );
    }

    const verificationMessage =
      verificationChannel === OtpDeliveryChannel.SMS
        ? 'Account created. Please check your mobile phone for the 6-digit verification code.'
        : 'Account created. Please check your email for the 6-digit verification code.';

    return successResponse(verificationMessage, {
      userId: user.id,
      email: user.email,
      verificationChannel,
      requiresEmailVerification: true,
    });
  }

  async login(dto: LoginDto) {
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });

    if (!user) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const isPasswordValid = await verifyPassword(
      user.passwordHash,
      dto.password,
    );
    if (!isPasswordValid) {
      throw new UnauthorizedException('Invalid email or password');
    }

    if (!user.isActive) {
      throw new UnauthorizedException('Invalid email or password');
    }

    if (!user.emailVerified) {
      throw new ForbiddenException({
        code: 'EMAIL_NOT_VERIFIED',
        message: 'Please verify your account first.',
      });
    }

    if (
      user.role !== AccessRole.ADMIN &&
      (await this.systemService?.isMaintenanceMode())
    ) {
      throw new ServiceUnavailableException({
        code: 'MAINTENANCE_MODE',
        message: MAINTENANCE_MODE_MESSAGE,
      });
    }

    const accessToken = this.issueAccessToken(user);

    return successResponse('Login successful', {
      userId: user.id,
      role: user.role.toLowerCase(),
      accessToken,
    });
  }

  async logout(tokenId: string, expiresAt: Date) {
    await this.prisma.revokedToken.deleteMany({
      where: { expiresAt: { lte: new Date() } },
    });
    await this.prisma.revokedToken.create({
      data: { tokenId, expiresAt },
    });

    return successResponse('Logged out successfully', {});
  }
}
