import { Transform } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  PASSWORD_NON_WHITESPACE_REGEX,
  PASSWORD_RESET_OTP_LENGTH,
  PASSWORD_RESET_OTP_REGEX,
} from '../../common/clinic.constants';
import {
  normalizePhMobile,
  PH_MOBILE_E164_REGEX,
} from '../../common/phone-number.util';
import { normalizeString } from '../../auth/dto/normalize-string';

export class UpdateProfileDto {
  @ApiProperty({
    example: 'Juan Dela Cruz',
    description: 'Updated display name shown across portals',
  })
  @Transform(({ value }) => normalizeString(value, (input) => input.trim()))
  @IsString()
  @IsNotEmpty({ message: 'Display name cannot be empty.' })
  @MaxLength(150)
  fullName!: string;
}

export class UpdateNotificationPreferencesDto {
  @ApiPropertyOptional({
    example: true,
    description: 'Enable or disable in-app notifications',
  })
  @IsOptional()
  @IsBoolean()
  inAppNotificationsEnabled?: boolean;

  @ApiPropertyOptional({
    example: true,
    description: 'Enable or disable non-OTP Email and SMS notifications',
  })
  @IsOptional()
  @IsBoolean()
  externalNotificationsEnabled?: boolean;
}

export class VerifyCurrentPasswordOtpDto {
  @ApiProperty({
    example: '123456',
    description: `${PASSWORD_RESET_OTP_LENGTH}-digit verification code sent to user email`,
  })
  @Transform(({ value }) => normalizeString(value, (input) => input.trim()))
  @IsString()
  @Matches(PASSWORD_RESET_OTP_REGEX, {
    message: `otp must be a ${PASSWORD_RESET_OTP_LENGTH}-digit numeric code`,
  })
  otp!: string;
}

export class ConfirmPasswordChangeDto {
  @ApiProperty({
    description: 'Single-use reset proof token returned after OTP verification',
  })
  @Transform(({ value }) => normalizeString(value, (input) => input.trim()))
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  resetToken!: string;

  @ApiProperty({
    example: 'NewSecurePassword123!',
    minLength: PASSWORD_MIN_LENGTH,
    maxLength: PASSWORD_MAX_LENGTH,
  })
  @IsString()
  @MinLength(PASSWORD_MIN_LENGTH)
  @MaxLength(PASSWORD_MAX_LENGTH)
  @Matches(PASSWORD_NON_WHITESPACE_REGEX, {
    message: 'newPassword must contain a non-whitespace character',
  })
  newPassword!: string;

  @ApiProperty({
    example: 'NewSecurePassword123!',
    minLength: PASSWORD_MIN_LENGTH,
    maxLength: PASSWORD_MAX_LENGTH,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(PASSWORD_MAX_LENGTH)
  confirmPassword!: string;
}

export class RequestPhoneChangeOtpDto {
  @ApiProperty({
    example: '+639171234567',
    description: 'New Philippine mobile number (09XXXXXXXXX or +639XXXXXXXXX)',
  })
  @Transform(({ value }) => normalizePhMobile(value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(30)
  @Matches(PH_MOBILE_E164_REGEX, {
    message:
      'newPhoneNumber must be a valid Philippine mobile number (09XXXXXXXXX or +639XXXXXXXXX)',
  })
  newPhoneNumber!: string;
}

export class VerifyPhoneChangeOtpDto extends RequestPhoneChangeOtpDto {
  @ApiProperty({
    example: '123456',
    description: `${PASSWORD_RESET_OTP_LENGTH}-digit verification code sent via SMS`,
  })
  @Transform(({ value }) => normalizeString(value, (input) => input.trim()))
  @IsString()
  @Matches(PASSWORD_RESET_OTP_REGEX, {
    message: `otp must be a ${PASSWORD_RESET_OTP_LENGTH}-digit numeric code`,
  })
  otp!: string;
}
