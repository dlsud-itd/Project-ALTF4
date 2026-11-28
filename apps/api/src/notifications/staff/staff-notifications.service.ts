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
export class StaffNotificationsService {
  private readonly logger = new Logger(StaffNotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  getStreamForStaff(userId: number): Observable<MessageEvent> {
    return this.notifications.getUserNotificationStream(userId);
  }

  listForStaff(
    userId: number,
    query: ListNotificationsQueryDto,
  ): Promise<NotificationsListResponseDto> {
    return this.notifications.listForUser(userId, query);
  }

  getUnreadCountForStaff(userId: number): Promise<{ unreadCount: number }> {
    return this.notifications.getUnreadCount(userId);
  }

  markAsReadForStaff(
    userId: number,
    notificationId: number,
  ): Promise<NotificationResponseDto> {
    return this.notifications.markAsRead(userId, notificationId);
  }

  markAllAsReadForStaff(userId: number): Promise<{ updatedCount: number }> {
    return this.notifications.markAllAsRead(userId);
  }

  async notifyActiveStaff(
    event: NotificationEvent,
    options?: { skipEmail?: boolean },
  ): Promise<number> {
    try {
      if (!this.prisma.user?.findMany) {
        return 0;
      }

      const staffUsers = await this.prisma.user.findMany({
        where: { role: AccessRole.STAFF, isActive: true },
        select: { id: true },
      });
      const staffIds = staffUsers.map((user) => user.id);
      if (staffIds.length === 0) {
        return 0;
      }

      return await this.notifications.createForRecipients(
        event,
        { [NotificationRecipientRole.STAFF]: staffIds },
        options,
      );
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Staff notification dispatch failed: ${reason}`);
      return 0;
    }
  }
}
