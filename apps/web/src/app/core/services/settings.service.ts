import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, tap } from 'rxjs';
import {
  ConfirmPasswordChangeRequest,
  ConfirmPasswordChangeResponse,
  RequestPasswordResetResponse,
  RequestPhoneChangeOtpResponse,
  UpdateNotificationPreferencesRequest,
  UpdateProfileRequest,
  UserProfileResponse,
  VerifyPasswordResetOtpResponse,
} from '../models/auth.models';
import { ApiConfigService } from './api-config.service';
import { AuthService } from './auth.service';

@Injectable({
  providedIn: 'root',
})
export class SettingsService {
  private readonly http = inject(HttpClient);
  private readonly apiConfig = inject(ApiConfigService);
  private readonly authService = inject(AuthService);

  private get usersBaseUrl(): string {
    return `${this.apiConfig.apiUrl}/users/me`;
  }

  loadProfile(): Observable<UserProfileResponse> {
    return this.authService
      .getProfile()
      .pipe(tap((profile) => this.authService.updateProfileState(profile)));
  }

  updateDisplayName(
    payload: UpdateProfileRequest,
  ): Observable<UserProfileResponse> {
    return this.http
      .patch<UserProfileResponse>(this.usersBaseUrl, payload)
      .pipe(tap((profile) => this.authService.updateProfileState(profile)));
  }

  updatePreferences(
    payload: UpdateNotificationPreferencesRequest,
  ): Observable<UserProfileResponse> {
    return this.http
      .patch<UserProfileResponse>(`${this.usersBaseUrl}/preferences`, payload)
      .pipe(tap((profile) => this.authService.updateProfileState(profile)));
  }

  requestPasswordChangeOtp(): Observable<RequestPasswordResetResponse> {
    return this.http.post<RequestPasswordResetResponse>(
      `${this.usersBaseUrl}/password/request-otp`,
      {},
    );
  }

  verifyPasswordChangeOtp(
    otp: string,
  ): Observable<VerifyPasswordResetOtpResponse> {
    return this.http.post<VerifyPasswordResetOtpResponse>(
      `${this.usersBaseUrl}/password/verify-otp`,
      { otp },
    );
  }

  confirmPasswordChange(
    payload: ConfirmPasswordChangeRequest,
  ): Observable<ConfirmPasswordChangeResponse> {
    return this.http
      .post<ConfirmPasswordChangeResponse>(
        `${this.usersBaseUrl}/password/confirm`,
        payload,
      )
      .pipe(tap((res) => this.authService.updateToken(res.accessToken)));
  }

  requestPhoneChangeOtp(
    newPhoneNumber: string,
  ): Observable<RequestPhoneChangeOtpResponse> {
    return this.http.post<RequestPhoneChangeOtpResponse>(
      `${this.usersBaseUrl}/phone/request-otp`,
      { newPhoneNumber },
    );
  }

  verifyPhoneChangeOtp(
    newPhoneNumber: string,
    otp: string,
  ): Observable<UserProfileResponse> {
    return this.http
      .post<UserProfileResponse>(`${this.usersBaseUrl}/phone/verify`, {
        newPhoneNumber,
        otp,
      })
      .pipe(tap((profile) => this.authService.updateProfileState(profile)));
  }

  removePhoneNumber(): Observable<UserProfileResponse> {
    return this.http
      .delete<UserProfileResponse>(`${this.usersBaseUrl}/phone`)
      .pipe(tap((profile) => this.authService.updateProfileState(profile)));
  }
}
