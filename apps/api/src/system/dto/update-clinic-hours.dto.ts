import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  Matches,
  Max,
  Min,
} from 'class-validator';
import {
  MAX_SLOT_MINUTES,
  MIN_SLOT_MINUTES,
} from '../../slots/clinic-hours.util';

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

export class UpdateClinicHoursDto {
  @ApiPropertyOptional({
    example: 30,
    minimum: MIN_SLOT_MINUTES,
    maximum: MAX_SLOT_MINUTES,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(MIN_SLOT_MINUTES)
  @Max(MAX_SLOT_MINUTES)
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

  @ApiPropertyOptional({
    enum: ['KEEP', 'CANCEL'],
    default: 'KEEP',
    description: 'What happens to active bookings from the start date.',
  })
  @IsOptional()
  @IsIn(['KEEP', 'CANCEL'])
  bookingAction?: 'KEEP' | 'CANCEL';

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
