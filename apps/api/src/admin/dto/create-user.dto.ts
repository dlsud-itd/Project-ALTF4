import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AccessRole, ClinicAffiliation } from '@prisma/client';
import { DLSUD_EMAIL_REGEX } from '../../common/clinic.constants';
import {
  normalizePhMobile,
  PH_MOBILE_E164_REGEX,
} from '../../common/phone-number.util';

export class AdminCreateUserDto {
  @ApiProperty({
    example: 'Dr. Jane Santos',
    description: "User's full name",
  })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  fullName!: string;

  @ApiProperty({
    example: 'janesantos@dlsud.edu.ph',
    description: "User's @dlsud.edu.ph email address",
  })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @MaxLength(254)
  @Matches(DLSUD_EMAIL_REGEX, {
    message: 'email must be a @dlsud.edu.ph address',
  })
  email!: string;

  @ApiProperty({
    example: '+639171234567',
    description: 'Philippine mobile number (09XXXXXXXXX or +639XXXXXXXXX)',
  })
  @Transform(({ value }: { value: unknown }) => normalizePhMobile(value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(30)
  @Matches(PH_MOBILE_E164_REGEX, {
    message:
      'phoneNumber must be a valid Philippine mobile number (09XXXXXXXXX or +639XXXXXXXXX)',
  })
  phoneNumber!: string;

  @ApiPropertyOptional({
    example: 'SecurePass123!',
    description:
      'Initial password. Leave out to have one generated and emailed to the user.',
    minLength: 6,
  })
  @IsOptional()
  @IsString()
  @MinLength(6)
  @Matches(/\S/, {
    message: 'password must contain a non-whitespace character',
  })
  password?: string;

  @ApiProperty({
    enum: AccessRole,
    example: AccessRole.STAFF,
    description: 'User access role',
  })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @IsEnum(AccessRole)
  role!: AccessRole;

  @ApiProperty({
    enum: ClinicAffiliation,
    example: ClinicAffiliation.STAFF,
    description: 'Clinic institutional affiliation',
  })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @IsEnum(ClinicAffiliation)
  affiliation!: ClinicAffiliation;
}
