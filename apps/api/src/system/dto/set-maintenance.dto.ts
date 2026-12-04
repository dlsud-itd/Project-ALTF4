import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean } from 'class-validator';

export class SetMaintenanceDto {
  @ApiProperty({
    example: true,
    description: 'Enable or disable system maintenance mode',
  })
  @IsBoolean()
  maintenanceMode!: boolean;
}
