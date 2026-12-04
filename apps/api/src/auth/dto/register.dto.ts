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
import { ClinicAffiliation } from '@prisma/client';
import { OtpDeliveryChannel } from '../otp-delivery.util';
import { normalizeString } from './normalize-string';
import {
  normalizePhMobile,
  PH_MOBILE_E164_REGEX,
} from '../../common/phone-number.util';
import {
  ALLOWED_REGISTRATION_EMAIL_REGEX,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  PASSWORD_NON_WHITESPACE_REGEX,
} from '../../common/clinic.constants';

export class RegisterDto {
  @ApiProperty({
    example: 'John Albert Masangkay',
    description: "User's full name",
  })
  @Transform(({ value }) => normalizeString(value, (input) => input.trim()))
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  fullName!: string;

  @ApiProperty({
    example: 'johnalbert@dlsud.edu.ph',
    description: "User's email address (@dlsud.edu.ph or @gmail.com)",
  })
  @Transform(({ value }) =>
    normalizeString(value, (input) => input.trim().toLowerCase()),
  )
  @IsEmail()
  @MaxLength(254)
  @Matches(ALLOWED_REGISTRATION_EMAIL_REGEX, {
    message: 'email must be a @dlsud.edu.ph or @gmail.com address',
  })
  email!: string;

  @ApiProperty({
    example: '+639171234567',
    description: 'Philippine mobile number (09XXXXXXXXX or +639XXXXXXXXX)',
  })
  @Transform(({ value }) => normalizePhMobile(value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(30)
  @Matches(PH_MOBILE_E164_REGEX, {
    message:
      'phoneNumber must be a valid Philippine mobile number (09XXXXXXXXX or +639XXXXXXXXX)',
  })
  phoneNumber!: string;

  @ApiProperty({
    example: 'SecurePassword123!',
    description: "User's password",
    minLength: PASSWORD_MIN_LENGTH,
    maxLength: PASSWORD_MAX_LENGTH,
  })
  @IsString()
  @MinLength(PASSWORD_MIN_LENGTH)
  @MaxLength(PASSWORD_MAX_LENGTH)
  @Matches(PASSWORD_NON_WHITESPACE_REGEX, {
    message: 'password must contain a non-whitespace character',
  })
  password!: string;

  @ApiProperty({
    enum: ClinicAffiliation,
    example: ClinicAffiliation.STUDENT,
    description: 'Affiliation with the institution',
  })
  @Transform(({ value }) =>
    normalizeString(value, (input) => input.trim().toUpperCase()),
  )
  @IsEnum(ClinicAffiliation)
  affiliation!: ClinicAffiliation;

  @ApiPropertyOptional({
    enum: OtpDeliveryChannel,
    default: OtpDeliveryChannel.EMAIL,
    description: 'Preferred channel for receiving the 6-digit verification code',
  })
  @IsOptional()
  @Transform(({ value }) =>
    normalizeString(value, (input) => input.trim().toUpperCase()),
  )
  @IsEnum(OtpDeliveryChannel)
  verificationChannel?: OtpDeliveryChannel;
}
