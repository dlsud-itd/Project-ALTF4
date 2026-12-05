import { ApiProperty } from '@nestjs/swagger';
import { IsEnum } from 'class-validator';

export enum MoveDirection {
  UP = 'UP',
  DOWN = 'DOWN',
}

export class MoveEntryDto {
  @ApiProperty({ enum: MoveDirection, example: MoveDirection.UP })
  @IsEnum(MoveDirection)
  direction!: MoveDirection;
}
