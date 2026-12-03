import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { AccessRole } from '@prisma/client';
import type { Request } from 'express';
import { AuthService } from '../auth/auth.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AuthenticatedUser } from '../auth/jwt.strategy';
import { PasswordResetService } from '../auth/password-reset.service';
import { successResponse } from '../common/api-response';
import {
  ConfirmPasswordChangeDto,
  RequestPhoneChangeOtpDto,
  UpdateNotificationPreferencesDto,
  UpdateProfileDto,
  VerifyCurrentPasswordOtpDto,
  VerifyPhoneChangeOtpDto,
} from './dto/settings.dto';
import { PhoneChangeService } from './phone-change.service';
import { UsersService } from './users.service';

@ApiTags('Users')
@Controller('users')
export class UsersController {
  constructor(
    private readonly usersService: UsersService,
    private readonly authService: AuthService,
    private readonly passwordResetService: PasswordResetService,
    private readonly phoneChangeService: PhoneChangeService,
  ) {}

  @Get('me')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Retrieve the authenticated user profile' })
  @ApiResponse({ status: 200, description: 'User profile retrieved' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  async getCurrentProfile(
    @Req() request: Request & { user: AuthenticatedUser },
  ) {
    return this.usersService.findById(request.user.id);
  }

  @Patch('me')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Update display name for authenticated user' })
  @ApiResponse({ status: 200, description: 'Profile updated successfully' })
  async updateCurrentProfile(
    @Req() request: Request & { user: AuthenticatedUser },
    @Body() dto: UpdateProfileDto,
  ) {
    return this.usersService.updateProfile(request.user.id, dto);
  }

  @Patch('me/preferences')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Update notification channel toggles' })
  @ApiResponse({ status: 200, description: 'Preferences updated successfully' })
  async updatePreferences(
    @Req() request: Request & { user: AuthenticatedUser },
    @Body() dto: UpdateNotificationPreferencesDto,
  ) {
    return this.usersService.updatePreferences(request.user.id, dto);
  }

  @Post('me/password/request-otp')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Send email OTP for authenticated user password change',
  })
  async requestPasswordChangeOtp(
    @Req() request: Request & { user: AuthenticatedUser },
  ) {
    return this.passwordResetService.requestResetForUser(
      request.user.id,
      this.extractClientIp(request),
    );
  }

  @Post('me/password/verify-otp')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Verify email OTP and issue single-use password change token',
  })
  async verifyPasswordChangeOtp(
    @Req() request: Request & { user: AuthenticatedUser },
    @Body() dto: VerifyCurrentPasswordOtpDto,
  ) {
    return this.passwordResetService.verifyOtpForUser(request.user.id, dto.otp);
  }

  @Post('me/password/confirm')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      'Complete password change using verified email OTP token and refresh JWT',
  })
  async confirmPasswordChange(
    @Req() request: Request & { user: AuthenticatedUser },
    @Body() dto: ConfirmPasswordChangeDto,
  ) {
    const updatedUser = await this.passwordResetService.resetPasswordForUser(
      request.user.id,
      dto.resetToken,
      dto.newPassword,
      dto.confirmPassword,
    );
    const accessToken = this.authService.issueAccessToken(updatedUser);

    return successResponse('Password updated successfully.', {
      accessToken,
    });
  }

  @Post('me/phone/request-otp')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Send 6-digit SMS verification OTP to a new mobile number',
  })
  async requestPhoneChangeOtp(
    @Req() request: Request & { user: AuthenticatedUser },
    @Body() dto: RequestPhoneChangeOtpDto,
  ) {
    return this.phoneChangeService.requestOtp(
      request.user.id,
      dto.newPhoneNumber,
      this.extractClientIp(request),
    );
  }

  @Post('me/phone/verify')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Verify SMS OTP and save the user new phone number',
  })
  async verifyPhoneChangeOtp(
    @Req() request: Request & { user: AuthenticatedUser },
    @Body() dto: VerifyPhoneChangeOtpDto,
  ) {
    await this.phoneChangeService.verifyAndApplyPhoneChange(
      request.user.id,
      dto.newPhoneNumber,
      dto.otp,
    );
    return this.usersService.findById(
      request.user.id,
      'Phone number verified and updated successfully.',
    );
  }

  @Delete('me/phone')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Remove the authenticated user mobile number',
  })
  @ApiResponse({ status: 200, description: 'Mobile number removed' })
  async removePhoneNumber(
    @Req() request: Request & { user: AuthenticatedUser },
  ) {
    return this.usersService.removePhoneNumber(request.user.id);
  }

  @Get(':id')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Retrieve the authenticated user profile by ID' })
  @ApiResponse({ status: 200, description: 'User profile retrieved' })
  @ApiResponse({
    status: 403,
    description: 'Cannot retrieve another user profile',
  })
  @ApiResponse({ status: 404, description: 'User not found' })
  async getProfile(
    @Param('id', ParseIntPipe) id: number,
    @Req() request: Request & { user: AuthenticatedUser },
  ) {
    const isSelf = id === request.user.id;
    const isAdmin = request.user.role === AccessRole.ADMIN;

    if (!isSelf && !isAdmin) {
      throw new ForbiddenException('Cannot retrieve another user profile');
    }

    return this.usersService.findById(id);
  }

  private extractClientIp(request: Request): string {
    return (
      (request.headers['x-forwarded-for'] as string | undefined)
        ?.split(',')[0]
        ?.trim() ||
      request.ip ||
      'unknown'
    );
  }
}
