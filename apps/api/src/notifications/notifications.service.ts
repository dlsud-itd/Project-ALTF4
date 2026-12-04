import {
  Injectable,
  Logger,
  MessageEvent,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  AccessRole,
  Notification,
  NotificationType,
  Prisma,
} from '@prisma/client';
import { Observable, Subject, filter, interval, map, merge } from 'rxjs';
import { PrismaService } from '../prisma/prisma.service';
import { EmailChannelService } from './channels/email-channel.service';
import { SmsChannelService } from './channels/sms-channel.service';
import {
  buildNotificationPayload,
  NOTIFICATION_EVENT_RULES,
  NotificationEvent,
  NotificationPayload,
  NotificationRecipientRole,
} from './notification-events';
import { ListNotificationsQueryDto } from './dto/list-notifications-query.dto';
import {
  NotificationResponseDto,
  NotificationsListResponseDto,
} from './dto/notification-response.dto';

const SSE_HEARTBEAT_INTERVAL_MS = 15_000;
const EXTERNAL_FAILURE_THRESHOLD = 2;
const EXTERNAL_FAILURE_WINDOW_MS = 10 * 60_000;

const ACCESS_ROLE_BY_RECIPIENT_ROLE: Record<
  NotificationRecipientRole,
  AccessRole
> = {
  [NotificationRecipientRole.PATIENT]: AccessRole.PATIENT,
  [NotificationRecipientRole.STAFF]: AccessRole.STAFF,
  [NotificationRecipientRole.ADMIN]: AccessRole.ADMIN,
};

const RECIPIENT_ROLE_BY_ACCESS_ROLE: Record<
  AccessRole,
  NotificationRecipientRole
> = {
  [AccessRole.PATIENT]: NotificationRecipientRole.PATIENT,
  [AccessRole.STAFF]: NotificationRecipientRole.STAFF,
  [AccessRole.ADMIN]: NotificationRecipientRole.ADMIN,
};

export interface NotificationRecipientIds {
  [NotificationRecipientRole.PATIENT]?: readonly number[];
  [NotificationRecipientRole.STAFF]?: readonly number[];
  [NotificationRecipientRole.ADMIN]?: readonly number[];
}

interface NotificationRecipientRecord {
  id: number;
  email?: string;
  fullName?: string;
  phoneNumber?: string | null;
  role?: AccessRole;
  inAppNotificationsEnabled?: boolean;
  externalNotificationsEnabled?: boolean;
}

interface UserNotificationStreamItem {
  userId: number;
  recipientRole: AccessRole;
  payload: NotificationPayload;
}

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);
  private readonly userNotificationEvents$ =
    new Subject<UserNotificationStreamItem>();
  private externalFailureTimestamps: number[] = [];

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly emailChannel?: EmailChannelService,
    @Optional() private readonly smsChannel?: SmsChannelService,
  ) {}

  getUserNotificationStream(
    userId: number,
    recipientRole?: AccessRole,
  ): Observable<MessageEvent> {
    const notifications$ = this.userNotificationEvents$.pipe(
      filter(
        (item) =>
          item.userId === userId &&
          (!recipientRole || item.recipientRole === recipientRole),
      ),
      map((item) => ({
        type: 'notification:created',
        data: {
          type: item.payload.type,
          title: item.payload.title,
          message: item.payload.message,
          appointmentId: item.payload.appointmentId ?? null,
          queueEntryId: item.payload.queueEntryId ?? null,
          timestamp: new Date().toISOString(),
        },
      })),
    );
    const heartbeat$ = interval(SSE_HEARTBEAT_INTERVAL_MS).pipe(
      map((): MessageEvent => ({
        type: 'heartbeat',
        data: { timestamp: new Date().toISOString() },
      })),
    );

    return merge(notifications$, heartbeat$);
  }

  async createForRecipients(
    event: NotificationEvent,
    recipientIdsByRole: NotificationRecipientIds,
    options?: { skipEmail?: boolean },
  ): Promise<number> {
    const allowedRoles: readonly NotificationRecipientRole[] =
      NOTIFICATION_EVENT_RULES[event.type].recipients;
    const requestedIds = [
      ...new Set(
        allowedRoles.flatMap((role) => recipientIdsByRole[role] ?? []),
      ),
    ];

    if (requestedIds.length === 0) {
      return 0;
    }

    const recipients = (await this.prisma.user.findMany({
      where: {
        id: { in: requestedIds },
        role: {
          in: allowedRoles.map((role) => ACCESS_ROLE_BY_RECIPIENT_ROLE[role]),
        },
      },
      select: {
        id: true,
        email: true,
        fullName: true,
        phoneNumber: true,
        role: true,
        inAppNotificationsEnabled: true,
        externalNotificationsEnabled: true,
      },
    })) as NotificationRecipientRecord[];

    if (recipients.length === 0) {
      return 0;
    }

    const rows = recipients.map((recipient) => {
      const accessRole = recipient.role ?? AccessRole.PATIENT;
      const payload = buildNotificationPayload(
        event,
        RECIPIENT_ROLE_BY_ACCESS_ROLE[accessRole],
      );
      return {
        recipient,
        accessRole,
        payload,
      };
    });

    const inAppRows = rows.filter(
      ({ recipient }) => recipient.inAppNotificationsEnabled !== false,
    );

    const result =
      inAppRows.length > 0
        ? await this.prisma.notification.createMany({
            data: inAppRows.map(({ recipient, accessRole, payload }) => ({
              ...payload,
              userId: recipient.id,
              recipientRole: accessRole,
            })),
          })
        : { count: 0 };

    for (const { recipient, accessRole, payload } of inAppRows) {
      this.userNotificationEvents$.next({
        userId: recipient.id,
        recipientRole: accessRole,
        payload,
      });
    }

    for (const { recipient, payload } of rows) {
      if (recipient.externalNotificationsEnabled === false) {
        continue;
      }

      void this.dispatchExternalChannels(
        [recipient],
        payload,
        options?.skipEmail,
      ).catch((error) => {
        const reason = error instanceof Error ? error.message : String(error);
        this.logger.warn(`External notification dispatch error: ${reason}`);
      });
    }

    return result.count;
  }

  async notifyWalkInSms(
    phoneNumber: string | null | undefined,
    event: NotificationEvent,
  ): Promise<void> {
    if (!phoneNumber || !this.smsChannel?.isEnabled()) {
      return;
    }
    const payload = buildNotificationPayload(event);
    await this.smsChannel.send({
      to: phoneNumber,
      type: payload.type,
      title: payload.title,
      message: payload.message,
    });
  }

  // Texts a self check-in patient the link back to their ticket. Kept short so
  // the link is never cut off by the single-SMS limit.
  async notifyWalkInTrackingSms(
    phoneNumber: string,
    ticketNumber: string,
    trackingUrl: string,
  ): Promise<void> {
    if (!this.smsChannel?.isEnabled()) {
      return;
    }
    await this.smsChannel.send({
      to: phoneNumber,
      type: NotificationType.QUEUE_STATUS_UPDATE,
      title: 'Queued',
      message: `Ticket ${ticketNumber}. Track it: ${trackingUrl}`,
    });
  }

  async notifyWalkInEmail(
    email: string | null | undefined,
    recipientName: string | null | undefined,
    event: NotificationEvent,
  ): Promise<void> {
    if (!email || !this.emailChannel?.isEnabled()) {
      return;
    }
    const payload = buildNotificationPayload(event);
    await this.emailChannel.send({
      to: email,
      recipientName: recipientName?.trim() || 'ClinicQueue Patient',
      type: payload.type,
      title: payload.title,
      message: payload.message,
    });
  }

  private async dispatchExternalChannels(
    recipients: readonly NotificationRecipientRecord[],
    payload: NotificationPayload,
    skipEmail = false,
  ): Promise<void> {
    const tasks: Promise<unknown>[] = [];

    for (const recipient of recipients) {
      if (!skipEmail && recipient.email && this.emailChannel?.isEnabled()) {
        tasks.push(
          this.emailChannel.send({
            to: recipient.email,
            recipientName: recipient.fullName || 'ClinicQueue User',
            type: payload.type,
            title: payload.title,
            message: payload.message,
          }),
        );
      }

      // Send SMS only to patient recipients to conserve SMS credits and gateway quota.
      if (
        recipient.phoneNumber &&
        recipient.role === AccessRole.PATIENT &&
        this.smsChannel?.isEnabled()
      ) {
        tasks.push(
          this.smsChannel.send({
            to: recipient.phoneNumber,
            type: payload.type,
            title: payload.title,
            message: payload.message,
          }),
        );
      }
    }

    if (tasks.length > 0) {
      const settled = await Promise.allSettled(tasks);
      const failureCount = settled.filter(
        (res) => res.status === 'rejected' || res.value === false,
      ).length;
      if (
        failureCount > 0 &&
        payload.type !== NotificationType.ADMIN_SYSTEM_ALERT
      ) {
        await this.recordExternalDeliveryFailure(failureCount, payload.type);
      }
    }
  }

  private async recordExternalDeliveryFailure(
    failureCount: number,
    sourceType: NotificationType,
  ): Promise<void> {
    const now = Date.now();
    const cutoff = now - EXTERNAL_FAILURE_WINDOW_MS;
    this.externalFailureTimestamps = this.externalFailureTimestamps.filter(
      (ts) => ts >= cutoff,
    );
    for (let i = 0; i < failureCount; i += 1) {
      this.externalFailureTimestamps.push(now);
    }

    if (this.externalFailureTimestamps.length < EXTERNAL_FAILURE_THRESHOLD) {
      return;
    }

    const totalFailures = this.externalFailureTimestamps.length;
    this.externalFailureTimestamps = [];

    try {
      if (!this.prisma.user?.findMany) {
        return;
      }
      const adminUsers = await this.prisma.user.findMany({
        where: { role: AccessRole.ADMIN, isActive: true },
        select: { id: true },
      });
      const adminIds = adminUsers.map((user) => user.id);
      if (adminIds.length === 0) {
        return;
      }

      await this.createForRecipients(
        {
          type: NotificationType.ADMIN_SYSTEM_ALERT,
          context: {
            title: 'Notification delivery failures',
            summary: `${totalFailures} external email/SMS notification delivery failures occurred recently (latest event: ${sourceType}).`,
          },
        },
        { [NotificationRecipientRole.ADMIN]: adminIds },
        { skipEmail: true },
      );
    } catch {
      // System alerts are non-blocking
    }
  }

  async listForUser(
    userId: number,
    query: ListNotificationsQueryDto,
    recipientRole?: AccessRole,
  ): Promise<NotificationsListResponseDto> {
    const scope = this.userScopeFilter(userId, recipientRole);
    const where: Prisma.NotificationWhereInput = {
      ...scope,
      ...(query.unreadOnly === 'true' ? { isRead: false } : {}),
    };
    const [notifications, totalCount, unreadCount] = await Promise.all([
      this.prisma.notification.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.notification.count({ where }),
      this.prisma.notification.count({
        where: { ...scope, isRead: false },
      }),
    ]);

    return {
      notifications: notifications.map((notification) =>
        this.toResponseDto(notification),
      ),
      unreadCount,
      totalCount,
      page: query.page,
      limit: query.limit,
    };
  }

  async getUnreadCount(
    userId: number,
    recipientRole?: AccessRole,
  ): Promise<{ unreadCount: number }> {
    const unreadCount = await this.prisma.notification.count({
      where: { ...this.userScopeFilter(userId, recipientRole), isRead: false },
    });
    return { unreadCount };
  }

  async markAsRead(
    userId: number,
    notificationId: number,
    recipientRole?: AccessRole,
  ): Promise<NotificationResponseDto> {
    const notification = await this.findOwnedNotificationOrThrow(
      userId,
      notificationId,
      recipientRole,
    );

    if (notification.isRead) {
      return this.toResponseDto(notification);
    }

    await this.prisma.notification.updateMany({
      where: {
        ...this.userScopeFilter(userId, recipientRole),
        id: notificationId,
        isRead: false,
      },
      data: { isRead: true, readAt: new Date() },
    });

    const updatedNotification = await this.findOwnedNotificationOrThrow(
      userId,
      notificationId,
      recipientRole,
    );
    return this.toResponseDto(updatedNotification);
  }

  async markAsUnread(
    userId: number,
    notificationId: number,
    recipientRole?: AccessRole,
  ): Promise<NotificationResponseDto> {
    const notification = await this.findOwnedNotificationOrThrow(
      userId,
      notificationId,
      recipientRole,
    );

    if (!notification.isRead) {
      return this.toResponseDto(notification);
    }

    await this.prisma.notification.updateMany({
      where: {
        ...this.userScopeFilter(userId, recipientRole),
        id: notificationId,
      },
      data: { isRead: false, readAt: null },
    });

    return this.toResponseDto(
      await this.findOwnedNotificationOrThrow(
        userId,
        notificationId,
        recipientRole,
      ),
    );
  }

  async markAllAsRead(
    userId: number,
    recipientRole?: AccessRole,
  ): Promise<{ updatedCount: number }> {
    const result = await this.prisma.notification.updateMany({
      where: { ...this.userScopeFilter(userId, recipientRole), isRead: false },
      data: { isRead: true, readAt: new Date() },
    });
    return { updatedCount: result.count };
  }

  private userScopeFilter(
    userId: number,
    recipientRole?: AccessRole,
  ): Prisma.NotificationWhereInput {
    return recipientRole ? { userId, recipientRole } : { userId };
  }

  private async findOwnedNotificationOrThrow(
    userId: number,
    notificationId: number,
    recipientRole?: AccessRole,
  ): Promise<Notification> {
    const notification = await this.prisma.notification.findFirst({
      where: {
        ...this.userScopeFilter(userId, recipientRole),
        id: notificationId,
      },
    });

    if (!notification) {
      throw new NotFoundException('Notification not found');
    }

    return notification;
  }

  private toResponseDto(notification: Notification): NotificationResponseDto {
    return {
      id: notification.id,
      type: notification.type,
      title: notification.title,
      message: notification.message,
      appointmentId: notification.appointmentId,
      queueEntryId: notification.queueEntryId,
      isRead: notification.isRead,
      readAt: notification.readAt,
      createdAt: notification.createdAt,
    };
  }
}
