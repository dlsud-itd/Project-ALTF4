import { Injectable, Logger, MessageEvent } from '@nestjs/common';
import { AccessRole } from '@prisma/client';
import { Observable } from 'rxjs';
import { PrismaService } from '../../prisma/prisma.service';
import { ListNotificationsQueryDto } from '../dto/list-notifications-query.dto';
import {
  NotificationResponseDto,
  NotificationsListResponseDto,
} from '../dto/notification-response.dto';
import {
  NotificationEvent,
  NotificationRecipientRole,
} from '../notification-events';
import { NotificationsService } from '../notifications.service';

@Injectable()
export class AdminNotificationsService {
  private readonly logger = new Logger(AdminNotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  getStreamForAdmin(userId: number): Observable<MessageEvent> {
    return this.notifications.getUserNotificationStream(
      userId,
      AccessRole.ADMIN,
    );
  }

  listForAdmin(
    userId: number,
    query: ListNotificationsQueryDto,
  ): Promise<NotificationsListResponseDto> {
    return this.notifications.listForUser(userId, query, AccessRole.ADMIN);
  }

  getUnreadCountForAdmin(userId: number): Promise<{ unreadCount: number }> {
    return this.notifications.getUnreadCount(userId, AccessRole.ADMIN);
  }

  markAsReadForAdmin(
    userId: number,
    notificationId: number,
  ): Promise<NotificationResponseDto> {
    return this.notifications.markAsRead(
      userId,
      notificationId,
      AccessRole.ADMIN,
    );
  }

  markAsUnreadForAdmin(
    userId: number,
    notificationId: number,
  ): Promise<NotificationResponseDto> {
    return this.notifications.markAsUnread(
      userId,
      notificationId,
      AccessRole.ADMIN,
    );
  }

  markAllAsReadForAdmin(userId: number): Promise<{ updatedCount: number }> {
    return this.notifications.markAllAsRead(userId, AccessRole.ADMIN);
  }

  async notifyActiveAdmins(
    event: NotificationEvent,
    options?: { skipEmail?: boolean },
  ): Promise<number> {
    try {
      if (!this.prisma.user?.findMany) {
        return 0;
      }

      const adminUsers = await this.prisma.user.findMany({
        where: { role: AccessRole.ADMIN, isActive: true },
        select: { id: true },
      });
      const adminIds = adminUsers.map((user) => user.id);
      if (adminIds.length === 0) {
        return 0;
      }

      return await this.notifications.createForRecipients(
        event,
        { [NotificationRecipientRole.ADMIN]: adminIds },
        options,
      );
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Admin notification dispatch failed: ${reason}`);
      return 0;
    }
  }
}
