import {
  Body,
  Controller,
  Get,
  Patch,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { AccessRole } from '@prisma/client';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { SystemService } from './system.service';
import { UpdateClinicHoursDto } from './dto/update-clinic-hours.dto';

@ApiTags('System')
@Controller('system')
export class SystemController {
  constructor(private readonly systemService: SystemService) {}

  @Get('status')
  @ApiOperation({
    summary: 'Retrieve public system status including maintenance mode state',
  })
  @ApiResponse({ status: 200, description: 'System status retrieved' })
  async getStatus() {
    return this.systemService.getStatus();
  }

  @Get('clinic-hours/preview')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(AccessRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      'Count bookings that a clinic hours change would cancel from a date (Admin)',
  })
  @ApiQuery({
    name: 'regenerateFrom',
    example: '2026-12-05',
    description: 'YYYY-MM-DD',
  })
  async previewClinicHours(
    @Query('regenerateFrom') regenerateFrom: string,
  ) {
    return this.systemService.previewClinicHoursChange(regenerateFrom);
  }

  @Patch('clinic-hours')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(AccessRole.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Update clinic hours and regenerate slots from a date (Admin)',
  })
  @ApiResponse({ status: 200, description: 'Clinic hours updated' })
  @ApiResponse({ status: 400, description: 'Inconsistent clinic hours' })
  async updateClinicHours(
    @Req() request: { user: { id: number } },
    @Body() dto: UpdateClinicHoursDto,
  ) {
    return this.systemService.updateClinicHours(request.user.id, dto);
  }
}
