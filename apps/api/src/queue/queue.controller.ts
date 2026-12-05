import {
  Controller,
  Post,
  Get,
  Patch,
  Param,
  Body,
  Request,
  ParseIntPipe,
  Res,
  UseGuards,
  Sse,
  MessageEvent,
} from '@nestjs/common';
import type { Response } from 'express';
import { Observable } from 'rxjs';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
} from '@nestjs/swagger';
import { AccessRole } from '@prisma/client';
import { QueueService } from './queue.service';
import { WalkInDto } from './dto/walk-in.dto';
import { CallNextDto } from './dto/call-next.dto';
import { MoveEntryDto } from './dto/move-entry.dto';
import { UpdateEntryStatusDto } from './dto/update-entry-status.dto';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { AuthenticatedUser } from '../auth/jwt.strategy';

// Controller exposing HTTP and Server-Sent Events endpoints for clinic queue management.
@ApiTags('Queue Management')
@Controller('queues')
export class QueueController {
  constructor(private readonly queueService: QueueService) {}

  // Streams real-time queue notifications and call events to clients via Server-Sent Events.
  @Sse(':queueId/events')
  @ApiOperation({
    summary: 'Stream real-time queue events via Server-Sent Events',
  })
  @ApiResponse({
    status: 200,
    description: 'Stream of queue events (queue:updated, queue:called)',
  })
  streamEvents(
    @Param('queueId', ParseIntPipe) queueId: number,
    @Res({ passthrough: true }) res: Response,
  ): Observable<MessageEvent> {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    return this.queueService.getQueueEvents(queueId);
  }

  @Get('walk-in-qr')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(AccessRole.STAFF, AccessRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Get today's walk-in QR code (Staff/Admin)" })
  getWalkInQr() {
    return this.queueService.getWalkInQr();
  }

  @Get('self-walk-in/:code')
  @ApiOperation({ summary: "Check a scanned walk-in QR code" })
  @ApiResponse({ status: 404, description: 'QR code is not valid today' })
  async getSelfWalkInInfo(@Param('code') code: string) {
    return this.queueService.getSelfWalkInInfo(code);
  }

  @Post('self-walk-in/:code')
  @ApiOperation({ summary: "Join today's queue from the walk-in QR code" })
  @ApiResponse({ status: 201, description: 'Walk-in ticket created' })
  @ApiResponse({ status: 404, description: 'QR code is not valid today' })
  @ApiResponse({ status: 409, description: 'Clinic closed or already queued' })
  async joinSelfWalkIn(@Param('code') code: string, @Body() dto: WalkInDto) {
    return this.queueService.joinSelfWalkIn(code, dto);
  }

  // Registers an online queue entry for an existing user or registered patient.
  @Post(':queueId/online')
  @ApiOperation({ summary: 'Join online queue' })
  @ApiResponse({ status: 201, description: 'Online queue entry created' })
  async joinOnline(
    @Param('queueId', ParseIntPipe) queueId: number,
    @Body() dto: WalkInDto,
  ) {
    return this.queueService.joinOnline(queueId, dto);
  }

  // Registers a walk-in patient, issues a sequential ticket, and enqueues the entry.
  @Post(':queueId/walk-in')
  @ApiOperation({ summary: 'Join walk-in queue session' })
  @ApiResponse({
    status: 201,
    description: 'Queue entry created and sequential ticket assigned',
  })
  @ApiResponse({ status: 400, description: 'Queue closed or invalid data' })
  @ApiResponse({ status: 404, description: 'Queue session not found' })
  async joinWalkIn(
    @Param('queueId', ParseIntPipe) queueId: number,
    @Body() dto: WalkInDto,
  ) {
    return this.queueService.joinWalkIn(queueId, dto);
  }

  @Post(':queueId/staff-generated')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(AccessRole.STAFF, AccessRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      'Create a staff-generated queue number for a patient present on-site',
  })
  async joinStaffGenerated(
    @Param('queueId', ParseIntPipe) queueId: number,
    @Body() dto: WalkInDto,
  ) {
    return this.queueService.joinStaffGenerated(queueId, dto);
  }

  @Get('today')
  @ApiOperation({ summary: "Get or create today's daily queue session" })
  @ApiResponse({
    status: 200,
    description: "Today's daily queue session retrieved or created",
  })
  async getTodayQueue() {
    return this.queueService.getTodayQueue();
  }

  @Get('track/:trackingToken')
  @ApiOperation({ summary: 'Look up queue status by tracking token' })
  async getTrackingStatus(@Param('trackingToken') trackingToken: string) {
    return this.queueService.getTrackingStatus(trackingToken);
  }

  @Get(':queueId/track/:trackingToken')
  @ApiOperation({ summary: 'Look up queue status by queue and tracking token' })
  async getTrackingStatusForQueue(
    @Param('queueId', ParseIntPipe) queueId: number,
    @Param('trackingToken') trackingToken: string,
  ) {
    return this.queueService.getTrackingStatus(trackingToken);
  }

  @Get(':queueId/my-entry')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(AccessRole.PATIENT)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Get active queue entry for the authenticated patient',
  })
  @ApiResponse({
    status: 200,
    description: 'Active queue entry retrieved or null if not in queue',
  })
  @ApiResponse({ status: 404, description: 'Queue session not found' })
  async getMyQueueEntry(
    @Param('queueId', ParseIntPipe) queueId: number,
    @Request() req: { user: AuthenticatedUser },
  ) {
    return this.queueService.getMyQueueEntry(queueId, req.user.id);
  }

  // Retrieves real-time summary statistics, current serving ticket, and waiting counts.
  @Get(':queueId/status')
  @ApiOperation({ summary: 'Get current operational status of the queue' })
  @ApiResponse({ status: 200, description: 'Queue real-time status retrieved' })
  @ApiResponse({ status: 404, description: 'Queue session not found' })
  async getStatus(@Param('queueId', ParseIntPipe) queueId: number) {
    return this.queueService.getQueueStatus(queueId);
  }

  @Get(':queueId/staff-status')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(AccessRole.STAFF, AccessRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Get queue status with patient details (Staff/Admin)',
  })
  @ApiResponse({
    status: 200,
    description: 'Queue operational status with patient details retrieved',
  })
  async getStaffStatus(@Param('queueId', ParseIntPipe) queueId: number) {
    return this.queueService.getStaffQueueStatus(queueId);
  }

  // Advances the queue and assigns the next waiting patient to a designated counter.
  @Post(':queueId/call-next')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(AccessRole.STAFF, AccessRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Advance queue and call next patient (Staff/Admin)',
  })
  @ApiResponse({ status: 200, description: 'Next patient called successfully' })
  @ApiResponse({ status: 400, description: 'Room or provider is invalid' })
  @ApiResponse({
    status: 409,
    description:
      'Queue is empty, the station is busy, or another staff member won the claim',
  })
  async callNext(
    @Param('queueId', ParseIntPipe) queueId: number,
    @Body() dto: CallNextDto,
  ) {
    return this.queueService.callNext(queueId, dto);
  }

  @Post(':queueId/recall-current')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(AccessRole.STAFF, AccessRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Re-announce the current called patient' })
  @ApiResponse({ status: 200, description: 'Current patient recalled' })
  async recallCurrent(@Param('queueId', ParseIntPipe) queueId: number) {
    return this.queueService.recallCurrent(queueId);
  }

  // Updates the lifecycle status or notes of a specific patient queue entry.
  @Patch(':queueId/entries/:entryId')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(AccessRole.STAFF, AccessRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Update status of specific queue entry (Staff/Admin)',
  })
  @ApiResponse({ status: 200, description: 'Queue entry updated successfully' })
  @ApiResponse({
    status: 400,
    description: 'Status or notes validation failed',
  })
  @ApiResponse({
    status: 404,
    description: 'Queue entry not found',
  })
  @ApiResponse({
    status: 409,
    description: 'Requested status transition is not allowed',
  })
  async updateEntryStatus(
    @Param('queueId', ParseIntPipe) queueId: number,
    @Param('entryId', ParseIntPipe) entryId: number,
    @Body() dto: UpdateEntryStatusDto,
  ) {
    return this.queueService.updateEntryStatus(queueId, entryId, dto);
  }

  @Post(':queueId/close')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(AccessRole.STAFF, AccessRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Close today queue for new check-ins and walk-ins' })
  async closeQueue(@Param('queueId', ParseIntPipe) queueId: number) {
    return this.queueService.closeQueue(queueId);
  }

  @Post(':queueId/reopen')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(AccessRole.STAFF, AccessRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Reopen today's queue after it was closed" })
  async reopenQueue(@Param('queueId', ParseIntPipe) queueId: number) {
    return this.queueService.reopenQueue(queueId);
  }

  @Post(':queueId/entries/:entryId/move')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(AccessRole.STAFF, AccessRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Move a waiting patient one place up or down' })
  async moveEntry(
    @Param('queueId', ParseIntPipe) queueId: number,
    @Param('entryId', ParseIntPipe) entryId: number,
    @Body() dto: MoveEntryDto,
    @Request() req: { user: AuthenticatedUser },
  ) {
    return this.queueService.moveEntry(queueId, entryId, dto.direction, req.user.id);
  }

  @Post(':queueId/missed/:appointmentId/call-now')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(AccessRole.STAFF, AccessRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Call a missed appointment patient immediately' })
  async callMissedNow(
    @Param('queueId', ParseIntPipe) queueId: number,
    @Param('appointmentId', ParseIntPipe) appointmentId: number,
    @Body() dto: CallNextDto,
  ) {
    return this.queueService.callMissedAppointmentNow(queueId, appointmentId, dto);
  }

  @Post(':queueId/missed/:appointmentId/carry-over')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(AccessRole.STAFF, AccessRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Carry over a missed patient to the next open slot today' })
  async carryOverMissed(
    @Param('appointmentId', ParseIntPipe) appointmentId: number,
  ) {
    return this.queueService.carryOverMissedAppointment(appointmentId);
  }

  @Post(':queueId/missed/:appointmentId/needs-reschedule')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(AccessRole.STAFF, AccessRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Move a missed patient to NEEDS_RESCHEDULE and notify them' })
  async sendRescheduleOffer(
    @Param('appointmentId', ParseIntPipe) appointmentId: number,
  ) {
    const moved = await this.queueService.sendRescheduleOfferForMissed(appointmentId);
    return { moved };
  }
}
