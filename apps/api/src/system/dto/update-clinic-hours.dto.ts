import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  Matches,
} from 'class-validator';
import { ALLOWED_SLOT_DURATIONS } from '../../slots/clinic-hours.util';

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

export class UpdateClinicHoursDto {
  @ApiPropertyOptional({ example: 30, enum: [30, 45, 60] })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @IsIn([...ALLOWED_SLOT_DURATIONS])
  slotDurationMinutes?: number;

  @ApiPropertyOptional({ example: '08:00', description: 'HH:mm' })
  @IsOptional()
  @Matches(TIME_PATTERN, { message: 'openingTime must use HH:mm format' })
  openingTime?: string;

  @ApiPropertyOptional({ example: '17:00', description: 'HH:mm' })
  @IsOptional()
  @Matches(TIME_PATTERN, { message: 'closingTime must use HH:mm format' })
  closingTime?: string;

  @ApiPropertyOptional({ example: '12:00', description: 'HH:mm or null' })
  @IsOptional()
  @Matches(TIME_PATTERN, { message: 'lunchStart must use HH:mm format' })
  lunchStart?: string | null;

  @ApiPropertyOptional({ example: '13:00', description: 'HH:mm or null' })
  @IsOptional()
  @Matches(TIME_PATTERN, { message: 'lunchEnd must use HH:mm format' })
  lunchEnd?: string | null;

  @ApiProperty({
    example: '2026-12-05',
    description:
      'Date to regenerate slots from (YYYY-MM-DD). Earlier slots are untouched.',
  })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'regenerateFrom must use YYYY-MM-DD format',
  })
  regenerateFrom!: string;
}
