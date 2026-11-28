import { Transform } from 'class-transformer';
import { IsEmail, IsString, Matches, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import {
  PASSWORD_RESET_OTP_LENGTH,
  PASSWORD_RESET_OTP_REGEX,
} from '../../common/clinic.constants';
import { normalizeString } from './normalize-string';

export class ResendVerificationDto {
  @ApiProperty({
    example: 'student@dlsud.edu.ph',
    description: 'Registered email address (@dlsud.edu.ph or @gmail.com)',
  })
  @Transform(({ value }) =>
    normalizeString(value, (input) => input.trim().toLowerCase()),
  )
  @IsEmail()
  @MaxLength(254)
  email!: string;
}

export class VerifyEmailDto extends ResendVerificationDto {
  @ApiProperty({
    example: '123456',
    description: `${PASSWORD_RESET_OTP_LENGTH}-digit verification code`,
  })
  @Transform(({ value }) => normalizeString(value, (input) => input.trim()))
  @IsString()
  @Matches(PASSWORD_RESET_OTP_REGEX, {
    message: `otp must be a ${PASSWORD_RESET_OTP_LENGTH}-digit numeric code`,
  })
  otp!: string;
}
