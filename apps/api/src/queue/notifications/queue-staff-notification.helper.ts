import { Logger } from '@nestjs/common';
import { AccessRole } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  NotificationEvent,
  NotificationRecipientRole,
} from '../../notifications/notification-events';
import { NotificationsService } from '../../notifications/notifications.service';

const logger = new Logger('QueueStaffNotification');

export async function notifyActiveStaffInApp(
  prisma: PrismaService,
  notifications: NotificationsService | undefined,
  event: NotificationEvent,
): Promise<void> {
  if (!notifications || !prisma.user?.findMany) {
    return;
  }

  try {
    const staffUsers = await prisma.user.findMany({
      where: { role: AccessRole.STAFF, isActive: true },
      select: { id: true },
    });
    const staffIds = staffUsers?.map((user) => user.id) ?? [];
    if (staffIds.length === 0) {
      return;
    }

    await notifications.createForRecipients(
      event,
      { [NotificationRecipientRole.STAFF]: staffIds },
      { skipEmail: true },
    );
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    logger.warn(`Staff in-app notification failed: ${reason}`);
  }
}
