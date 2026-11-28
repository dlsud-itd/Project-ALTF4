import { NotFoundException } from '@nestjs/common';
import { NotificationsService } from './notifications.service';
import {
  mockPrisma,
  resetNotificationMocks,
  sharedNotification,
} from './notifications.test-utils';

describe('NotificationsService – read & mark-read', () => {
  let service: NotificationsService;

  beforeEach(() => {
    service = resetNotificationMocks();
  });

  it('lists only the authenticated user notifications with unread count', async () => {
    mockPrisma.notification.findMany.mockResolvedValue([sharedNotification]);
    mockPrisma.notification.count
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(2);

    const result = await service.listForUser(7, {
      page: 1,
      limit: 20,
      unreadOnly: undefined,
    });

    expect(mockPrisma.notification.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: 7 },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: 0,
        take: 20,
      }),
    );
    expect(result).toMatchObject({
      notifications: [{ id: 12, isRead: false }],
      unreadCount: 2,
      totalCount: 1,
    });
    expect(result.notifications[0]).not.toHaveProperty('userId');
  });

  it('applies the unread-only filter while counting all unread notifications', async () => {
    mockPrisma.notification.count
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(2);

    const result = await service.listForUser(7, {
      page: 2,
      limit: 10,
      unreadOnly: 'true',
    });

    expect(mockPrisma.notification.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: 7, isRead: false },
        skip: 10,
        take: 10,
      }),
    );
    expect(result.totalCount).toBe(1);
    expect(result.unreadCount).toBe(2);
  });

  it('returns the authenticated user unread count', async () => {
    mockPrisma.notification.count.mockResolvedValue(3);
    await expect(service.getUnreadCount(7)).resolves.toEqual({ unreadCount: 3 });
    expect(mockPrisma.notification.count).toHaveBeenCalledWith({
      where: { userId: 7, isRead: false },
    });
  });

  it('sets readAt when marking an unread notification as read', async () => {
    const updatedNotification = {
      ...sharedNotification,
      isRead: true,
      readAt: new Date('2026-11-20T08:15:00.000Z'),
    };
    mockPrisma.notification.findFirst
      .mockResolvedValueOnce(sharedNotification)
      .mockResolvedValueOnce(updatedNotification);

    const result = await service.markAsRead(7, sharedNotification.id);

    const updateData = mockPrisma.notification.updateMany.mock.calls[0][0].data;
    expect(updateData.isRead).toBe(true);
    expect(updateData.readAt).toBeInstanceOf(Date);
    expect(mockPrisma.notification.updateMany).toHaveBeenCalledWith({
      where: { userId: 7, id: sharedNotification.id, isRead: false },
      data: updateData,
    });
    expect(result.isRead).toBe(true);
    expect(result.readAt).toEqual(updatedNotification.readAt);
  });

  it('does not overwrite readAt when marking an already-read notification', async () => {
    const originalReadAt = new Date('2026-11-20T08:15:00.000Z');
    mockPrisma.notification.findFirst.mockResolvedValue({
      ...sharedNotification,
      isRead: true,
      readAt: originalReadAt,
    });

    const result = await service.markAsRead(7, sharedNotification.id);

    expect(result.readAt).toEqual(originalReadAt);
    expect(mockPrisma.notification.updateMany).not.toHaveBeenCalled();
    expect(mockPrisma.notification.findFirst).toHaveBeenCalledTimes(1);
  });

  it('returns 404 when the notification does not exist', async () => {
    await expect(service.markAsRead(7, 99)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('returns the same 404 when the notification belongs to another user', async () => {
    await expect(
      service.markAsRead(7, sharedNotification.id),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(mockPrisma.notification.findFirst).toHaveBeenCalledWith({
      where: { userId: 7, id: sharedNotification.id },
    });
  });

  it('marks only the authenticated user unread notifications as read', async () => {
    mockPrisma.notification.updateMany.mockResolvedValue({ count: 2 });

    await expect(service.markAllAsRead(7)).resolves.toEqual({
      updatedCount: 2,
    });
    const updateData = mockPrisma.notification.updateMany.mock.calls[0][0].data;
    expect(updateData.isRead).toBe(true);
    expect(updateData.readAt).toBeInstanceOf(Date);
    expect(mockPrisma.notification.updateMany).toHaveBeenCalledWith({
      where: { userId: 7, isRead: false },
      data: updateData,
    });
  });
});
