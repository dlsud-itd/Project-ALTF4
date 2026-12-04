import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { successResponse } from '../common/api-response';
import {
  UpdateNotificationPreferencesDto,
  UpdateProfileDto,
} from './dto/settings.dto';

const USER_PROFILE_SELECT = {
  id: true,
  fullName: true,
  email: true,
  phoneNumber: true,
  affiliation: true,
  role: true,
  isActive: true,
  inAppNotificationsEnabled: true,
  externalNotificationsEnabled: true,
} as const;

type UserProfileRecord = {
  id: number;
  fullName: string;
  email: string;
  phoneNumber: string | null;
  affiliation: { toLowerCase(): string };
  role: { toLowerCase(): string };
  isActive: boolean;
  inAppNotificationsEnabled?: boolean;
  externalNotificationsEnabled?: boolean;
};

// Service responsible for user profile retrieval and account settings updates.
@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  async findById(id: number, message = 'User profile retrieved successfully') {
    const user = await this.prisma.user.findUnique({
      where: { id },
      select: USER_PROFILE_SELECT,
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    return successResponse(message, this.formatProfile(user));
  }

  async updateProfile(userId: number, dto: UpdateProfileDto) {
    const trimmedName = dto.fullName.trim();
    if (!trimmedName) {
      throw new BadRequestException('Display name cannot be empty.');
    }

    const existing = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, fullName: true },
    });
    if (!existing) {
      throw new NotFoundException('User not found');
    }

    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: { fullName: trimmedName },
      select: USER_PROFILE_SELECT,
    });

    try {
      await this.prisma.auditLog.create({
        data: {
          actorId: userId,
          action: 'USER_PROFILE_UPDATED',
          entityTable: 'app_user',
          entityId: userId,
          description: 'User updated display name',
          oldValues: { fullName: existing.fullName },
          newValues: { fullName: updated.fullName },
        },
      });
    } catch {
      // Non-blocking audit log
    }

    return successResponse(
      'Profile details saved successfully.',
      this.formatProfile(updated),
    );
  }

  async updatePreferences(
    userId: number,
    dto: UpdateNotificationPreferencesDto,
  ) {
    if (
      dto.inAppNotificationsEnabled === undefined &&
      dto.externalNotificationsEnabled === undefined
    ) {
      throw new BadRequestException(
        'At least one notification preference must be provided.',
      );
    }

    const existing = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundException('User not found');
    }

    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: {
        ...(dto.inAppNotificationsEnabled !== undefined
          ? { inAppNotificationsEnabled: dto.inAppNotificationsEnabled }
          : {}),
        ...(dto.externalNotificationsEnabled !== undefined
          ? { externalNotificationsEnabled: dto.externalNotificationsEnabled }
          : {}),
      },
      select: USER_PROFILE_SELECT,
    });

    return successResponse(
      'Notification preferences updated.',
      this.formatProfile(updated),
    );
  }

  async removePhoneNumber(userId: number) {
    const existing = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, phoneNumber: true },
    });
    if (!existing) {
      throw new NotFoundException('User not found');
    }

    if (!existing.phoneNumber) {
      return this.findById(userId, 'No mobile number to remove.');
    }

    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: { phoneNumber: null },
      select: USER_PROFILE_SELECT,
    });

    try {
      await this.prisma.auditLog.create({
        data: {
          actorId: userId,
          action: 'USER_PHONE_REMOVED',
          entityTable: 'app_user',
          entityId: userId,
          description: 'User removed mobile number from account settings',
        },
      });
    } catch {
      // Non-blocking audit log
    }

    return successResponse(
      'Mobile number removed successfully.',
      this.formatProfile(updated),
    );
  }

  private formatProfile(user: UserProfileRecord) {
    return {
      id: user.id,
      fullName: user.fullName,
      email: user.email,
      phoneNumber: user.phoneNumber,
      affiliation: user.affiliation.toLowerCase(),
      role: user.role.toLowerCase(),
      isActive: user.isActive,
      inAppNotificationsEnabled: user.inAppNotificationsEnabled ?? true,
      externalNotificationsEnabled: user.externalNotificationsEnabled ?? true,
    };
  }
}
