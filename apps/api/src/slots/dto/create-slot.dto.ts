import {
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsString,
  Matches,
  ValidateIf,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ALLOWED_SLOT_CAPACITIES } from '../../common/clinic.constants';

export class CreateSlotDto {
  @ApiProperty({
    example: '2026-11-12',
    description: 'Date of the clinic slot (YYYY-MM-DD)',
  })
  @IsDateString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsNotEmpty()
  clinicDate!: string;

  @ApiProperty({ example: '10:15', description: 'Slot start time (HH:mm)' })
  @IsString()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/)
  @IsNotEmpty()
  startTime!: string;

  @ApiProperty({ example: '10:45', description: 'Slot end time (HH:mm)' })
  @IsString()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/)
  @IsNotEmpty()
  endTime!: string;

  @ApiProperty({
    example: 3,
    description: 'Slot capacity (1, 2, or 3)',
    enum: [...ALLOWED_SLOT_CAPACITIES],
  })
  @IsInt()
  @IsIn([...ALLOWED_SLOT_CAPACITIES], {
    message: 'Capacity must be 1, 2, or 3',
  })
  capacity!: number;

  @ApiPropertyOptional({
    example: true,
    description: 'Whether the slot is open for bookings',
    default: true,
  })
  @IsBoolean()
  @ValidateIf((_object: object, value: unknown) => value !== undefined)
  isBookable?: boolean;
}
