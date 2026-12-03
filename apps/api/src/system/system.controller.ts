import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { SystemService } from './system.service';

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
}
