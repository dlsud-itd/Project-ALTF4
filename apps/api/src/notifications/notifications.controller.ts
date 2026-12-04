import {
  Controller,
  Get,
  MessageEvent,
  Param,
  ParseIntPipe,
  Patch,
  Query,
  Request,
  Res,
  Sse,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { Observable } from 'rxjs';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { AccessRole } from '@prisma/client';
import { AuthenticatedUser } from '../auth/jwt.strategy';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ListNotificationsQueryDto } from './dto/list-notifications-query.dto';
import {
  MarkAllNotificationsReadResponseDto,
  NotificationResponseDto,
  NotificationsListResponseDto,
  UnreadCountResponseDto,
} from './dto/notification-response.dto';
import { NotificationsService } from './notifications.service';

@ApiTags('Notifications')
@Controller('notifications')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
export class NotificationsController {
  constructor(private readonly notificationsService: NotificationsService) {}

  @Get()
  @ApiOperation({ summary: "List the authenticated user's notifications" })
  @ApiResponse({ status: 200, type: NotificationsListResponseDto })
  async list(
    @Request() request: { user: AuthenticatedUser },
    @Query() query: ListNotificationsQueryDto,
  ): Promise<NotificationsListResponseDto> {
    return this.notificationsService.listForUser(
      request.user.id,
      query,
      request.user.role as AccessRole,
    );
  }

  @Get('unread-count')
  @ApiOperation({ summary: "Get the authenticated user's unread count" })
  @ApiResponse({ status: 200, type: UnreadCountResponseDto })
  async getUnreadCount(
    @Request() request: { user: AuthenticatedUser },
  ): Promise<UnreadCountResponseDto> {
    return this.notificationsService.getUnreadCount(
      request.user.id,
      request.user.role as AccessRole,
    );
  }

  @Sse('stream')
  @ApiOperation({
    summary: 'Stream real-time notifications for the authenticated user',
  })
  stream(
    @Request() request: { user: AuthenticatedUser },
    @Res({ passthrough: true }) res: Response,
  ): Observable<MessageEvent> {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    return this.notificationsService.getUserNotificationStream(
      request.user.id,
      request.user.role as AccessRole,
    );
  }

  @Patch('read-all')
  @ApiOperation({ summary: "Mark the authenticated user's notifications read" })
  @ApiResponse({ status: 200, type: MarkAllNotificationsReadResponseDto })
  async markAllAsRead(
    @Request() request: { user: AuthenticatedUser },
  ): Promise<MarkAllNotificationsReadResponseDto> {
    return this.notificationsService.markAllAsRead(
      request.user.id,
      request.user.role as AccessRole,
    );
  }

  @Patch(':id/read')
  @ApiOperation({ summary: 'Mark an owned notification as read' })
  @ApiResponse({ status: 200, type: NotificationResponseDto })
  @ApiResponse({ status: 404, description: 'Notification not found' })
  async markAsRead(
    @Request() request: { user: AuthenticatedUser },
    @Param('id', ParseIntPipe) notificationId: number,
  ): Promise<NotificationResponseDto> {
    return this.notificationsService.markAsRead(
      request.user.id,
      notificationId,
      request.user.role as AccessRole,
    );
  }

  @Patch(':id/unread')
  @ApiOperation({ summary: 'Mark an owned notification as unread' })
  @ApiResponse({ status: 200, type: NotificationResponseDto })
  @ApiResponse({ status: 404, description: 'Notification not found' })
  async markAsUnread(
    @Request() request: { user: AuthenticatedUser },
    @Param('id', ParseIntPipe) notificationId: number,
  ): Promise<NotificationResponseDto> {
    return this.notificationsService.markAsUnread(
      request.user.id,
      notificationId,
      request.user.role as AccessRole,
    );
  }
}
