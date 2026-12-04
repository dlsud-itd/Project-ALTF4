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
import { StaffNotificationsService } from './staff-notifications.service';

@ApiTags('Staff Notifications')
@Controller('staff/notifications')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(AccessRole.STAFF)
@ApiBearerAuth()
export class StaffNotificationsController {
  constructor(
    private readonly staffNotificationsService: StaffNotificationsService,
  ) {}

  @Get()
  @ApiOperation({
    summary: "List the authenticated staff user's notifications",
  })
  @ApiResponse({ status: 200, type: NotificationsListResponseDto })
  async list(
    @Request() request: { user: AuthenticatedUser },
    @Query() query: ListNotificationsQueryDto,
  ): Promise<NotificationsListResponseDto> {
    return this.staffNotificationsService.listForStaff(
      request.user.id,
      query,
      request.user.role as AccessRole,
    );
  }

  @Get('unread-count')
  @ApiOperation({ summary: "Get the authenticated staff user's unread count" })
  @ApiResponse({ status: 200, type: UnreadCountResponseDto })
  async getUnreadCount(
    @Request() request: { user: AuthenticatedUser },
  ): Promise<UnreadCountResponseDto> {
    return this.staffNotificationsService.getUnreadCountForStaff(
      request.user.id,
      request.user.role as AccessRole,
    );
  }

  @Sse('stream')
  @ApiOperation({
    summary: 'Stream real-time notifications for the authenticated staff user',
  })
  stream(
    @Request() request: { user: AuthenticatedUser },
  ): Observable<MessageEvent> {
    return this.staffNotificationsService.getStreamForStaff(
      request.user.id,
      request.user.role as AccessRole,
    );
  }

  @Patch('read-all')
  @ApiOperation({
    summary: "Mark all of the authenticated staff user's notifications read",
  })
  @ApiResponse({ status: 200, type: MarkAllNotificationsReadResponseDto })
  async markAllAsRead(
    @Request() request: { user: AuthenticatedUser },
  ): Promise<MarkAllNotificationsReadResponseDto> {
    return this.staffNotificationsService.markAllAsReadForStaff(
      request.user.id,
      request.user.role as AccessRole,
    );
  }

  @Patch(':id/read')
  @ApiOperation({ summary: 'Mark an owned staff notification as read' })
  @ApiResponse({ status: 200, type: NotificationResponseDto })
  @ApiResponse({ status: 404, description: 'Notification not found' })
  async markAsRead(
    @Request() request: { user: AuthenticatedUser },
    @Param('id', ParseIntPipe) notificationId: number,
  ): Promise<NotificationResponseDto> {
    return this.staffNotificationsService.markAsReadForStaff(
      request.user.id,
      notificationId,
      request.user.role as AccessRole,
    );
  }

  @Patch(':id/unread')
  @ApiOperation({ summary: 'Mark an owned staff notification as unread' })
  @ApiResponse({ status: 200, type: NotificationResponseDto })
  @ApiResponse({ status: 404, description: 'Notification not found' })
  async markAsUnread(
    @Request() request: { user: AuthenticatedUser },
    @Param('id', ParseIntPipe) notificationId: number,
  ): Promise<NotificationResponseDto> {
    return this.staffNotificationsService.markAsUnreadForStaff(
      request.user.id,
      notificationId,
      request.user.role as AccessRole,
    );
  }
}
