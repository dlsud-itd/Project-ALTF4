import {
  Controller,
  Get,
  MessageEvent,
  Param,
  ParseIntPipe,
  Patch,
  Query,
  Request,
  Sse,
  UseGuards,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { AccessRole } from '@prisma/client';
import { AuthenticatedUser } from '../../auth/jwt.strategy';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { Roles } from '../../auth/roles.decorator';
import { RolesGuard } from '../../auth/roles.guard';
import { ListNotificationsQueryDto } from '../dto/list-notifications-query.dto';
import {
  MarkAllNotificationsReadResponseDto,
  NotificationResponseDto,
  NotificationsListResponseDto,
  UnreadCountResponseDto,
} from '../dto/notification-response.dto';
import { AdminNotificationsService } from './admin-notifications.service';

@ApiTags('Admin Notifications')
@Controller('admin/notifications')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(AccessRole.ADMIN)
@ApiBearerAuth()
export class AdminNotificationsController {
  constructor(
    private readonly adminNotificationsService: AdminNotificationsService,
  ) {}

  @Get()
  @ApiOperation({ summary: "List the authenticated admin's notifications" })
  @ApiResponse({ status: 200, type: NotificationsListResponseDto })
  async list(
    @Request() request: { user: AuthenticatedUser },
    @Query() query: ListNotificationsQueryDto,
  ): Promise<NotificationsListResponseDto> {
    return this.adminNotificationsService.listForAdmin(request.user.id, query);
  }

  @Get('unread-count')
  @ApiOperation({ summary: "Get the authenticated admin's unread count" })
  @ApiResponse({ status: 200, type: UnreadCountResponseDto })
  async getUnreadCount(
    @Request() request: { user: AuthenticatedUser },
  ): Promise<UnreadCountResponseDto> {
    return this.adminNotificationsService.getUnreadCountForAdmin(
      request.user.id,
    );
  }

  @Sse('stream')
  @ApiOperation({
    summary: 'Stream real-time notifications for the authenticated admin',
  })
  stream(
    @Request() request: { user: AuthenticatedUser },
  ): Observable<MessageEvent> {
    return this.adminNotificationsService.getStreamForAdmin(request.user.id);
  }

  @Patch('read-all')
  @ApiOperation({
    summary: "Mark all of the authenticated admin's notifications read",
  })
  @ApiResponse({ status: 200, type: MarkAllNotificationsReadResponseDto })
  async markAllAsRead(
    @Request() request: { user: AuthenticatedUser },
  ): Promise<MarkAllNotificationsReadResponseDto> {
    return this.adminNotificationsService.markAllAsReadForAdmin(
      request.user.id,
    );
  }

  @Patch(':id/read')
  @ApiOperation({ summary: 'Mark an owned admin notification as read' })
  @ApiResponse({ status: 200, type: NotificationResponseDto })
  @ApiResponse({ status: 404, description: 'Notification not found' })
  async markAsRead(
    @Request() request: { user: AuthenticatedUser },
    @Param('id', ParseIntPipe) notificationId: number,
  ): Promise<NotificationResponseDto> {
    return this.adminNotificationsService.markAsReadForAdmin(
      request.user.id,
      notificationId,
    );
  }

  @Patch(':id/unread')
  @ApiOperation({ summary: 'Mark an owned admin notification as unread' })
  @ApiResponse({ status: 200, type: NotificationResponseDto })
  @ApiResponse({ status: 404, description: 'Notification not found' })
  async markAsUnread(
    @Request() request: { user: AuthenticatedUser },
    @Param('id', ParseIntPipe) notificationId: number,
  ): Promise<NotificationResponseDto> {
    return this.adminNotificationsService.markAsUnreadForAdmin(
      request.user.id,
      notificationId,
    );
  }
}
