import { Component, DestroyRef, inject, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Subscription, interval, takeWhile } from 'rxjs';
import { Button } from 'primeng/button';
import { InputText } from 'primeng/inputtext';
import { Message } from 'primeng/message';
import {
  PASSWORD_RESET_OTP_LENGTH,
  PASSWORD_RESET_RESEND_COOLDOWN_SECONDS,
} from '@core/config/clinic.constants';
import { ResendVerificationResponse, VerificationChannel } from '@core/models';
import { AuthService } from '@core/services';
import { getErrorMessage } from '@core/utils';
import {
  AuthBrandComponent,
  AuthCardComponent,
  VerificationChannelSelectorComponent,
} from '@shared/ui';

const OTP_PATTERN = /^\d{6}$/;

@Component({
  selector: 'app-verify-email',
  standalone: true,
  imports: [
    ReactiveFormsModule,
    RouterLink,
    Button,
    InputText,
    Message,
    AuthBrandComponent,
    AuthCardComponent,
    VerificationChannelSelectorComponent,
  ],
  templateUrl: './verify-email.component.html',
  styleUrls: ['../auth-form.scss', './verify-email.component.scss'],
})
export class VerifyEmailComponent {
  private readonly fb: FormBuilder = inject(FormBuilder);
  private readonly authService: AuthService = inject(AuthService);
  private readonly router: Router = inject(Router);
  private readonly route: ActivatedRoute = inject(ActivatedRoute);
  private readonly destroyRef: DestroyRef = inject(DestroyRef);

  private countdownSub: Subscription | null = null;

  private readonly initialChannel =
    this.route.snapshot.queryParamMap.get('channel') === VerificationChannel.SMS
      ? VerificationChannel.SMS
      : VerificationChannel.EMAIL;

  readonly Channel = VerificationChannel;
  readonly otpLength = PASSWORD_RESET_OTP_LENGTH;
  readonly loading = signal<boolean>(false);
  readonly resending = signal<boolean>(false);
  readonly showResendOptions = signal<boolean>(false);
  readonly sentChannel = signal<VerificationChannel>(this.initialChannel);
  readonly errorMessage = signal<string | null>(null);
  readonly infoMessage = signal<string | null>(
    this.route.snapshot.queryParamMap.get('sent') === '1'
      ? this.initialChannel === VerificationChannel.SMS
        ? 'We sent a 6-digit verification code via SMS to your registered mobile number.'
        : 'We sent a 6-digit verification code to your email.'
      : null,
  );
  readonly resendCooldown = signal<number>(0);

  readonly form = this.fb.nonNullable.group({
    email: [
      this.route.snapshot.queryParamMap.get('email') ?? '',
      {
        validators: [
          Validators.required,
          Validators.email,
          Validators.maxLength(254),
        ],
      },
    ],
    channel: this.fb.nonNullable.control<VerificationChannel>(
      this.initialChannel,
    ),
    otp: [
      '',
      {
        validators: [Validators.required, Validators.pattern(OTP_PATTERN)],
      },
    ],
  });

  showError(controlName: 'email' | 'otp'): boolean {
    const control = this.form.controls[controlName];
    return control.invalid && (control.touched || control.dirty);
  }

  onOtpInput(event: Event): void {
    const input = event.target as HTMLInputElement;
    const digitsOnly = input.value
      .replace(/\D/g, '')
      .slice(0, PASSWORD_RESET_OTP_LENGTH);
    if (input.value !== digitsOnly) {
      input.value = digitsOnly;
    }
    this.form.controls.otp.setValue(digitsOnly);
  }

  onSubmit(): void {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    const { email, otp } = this.form.getRawValue();
    this.loading.set(true);
    this.errorMessage.set(null);

    this.authService
      .verifyEmail({
        email: email.trim().toLowerCase(),
        otp,
      })
      .subscribe({
        next: (): void => {
          this.loading.set(false);
          this.stopCountdown();
          void this.router.navigate(['/login'], {
            queryParams: { verified: 'success' },
          });
        },
        error: (error: HttpErrorResponse): void => {
          this.loading.set(false);
          this.errorMessage.set(
            getErrorMessage(error, 'Invalid or expired verification code.'),
          );
        },
      });
  }

  openResendOptions(): void {
    if (this.resendCooldown() > 0 || this.resending() || this.loading()) {
      return;
    }
    this.errorMessage.set(null);
    this.showResendOptions.set(true);
  }

  closeResendOptions(): void {
    this.showResendOptions.set(false);
  }

  onResend(): void {
    const emailControl = this.form.controls.email;
    if (emailControl.invalid) {
      emailControl.markAsTouched();
      return;
    }
    if (this.resendCooldown() > 0 || this.resending()) {
      return;
    }

    const email = emailControl.getRawValue().trim().toLowerCase();
    const channel = this.form.controls.channel.getRawValue();
    this.resending.set(true);
    this.errorMessage.set(null);
    this.infoMessage.set(null);

    this.authService.resendVerification({ email, channel }).subscribe({
      next: (res: ResendVerificationResponse): void => {
        this.resending.set(false);
        this.sentChannel.set(channel);
        this.showResendOptions.set(false);
        this.infoMessage.set(res.message);
        this.startCountdown(
          res.cooldownSeconds || PASSWORD_RESET_RESEND_COOLDOWN_SECONDS,
        );
      },
      error: (error: HttpErrorResponse): void => {
        this.resending.set(false);
        this.errorMessage.set(
          getErrorMessage(
            error,
            'Unable to resend verification code right now.',
          ),
        );
      },
    });
  }

  private startCountdown(seconds: number): void {
    this.stopCountdown();
    this.resendCooldown.set(seconds);
    this.countdownSub = interval(1000)
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        takeWhile((): boolean => this.resendCooldown() > 0),
      )
      .subscribe((): void => {
        const nextValue = this.resendCooldown() - 1;
        this.resendCooldown.set(nextValue > 0 ? nextValue : 0);
      });
  }

  private stopCountdown(): void {
    if (this.countdownSub) {
      this.countdownSub.unsubscribe();
      this.countdownSub = null;
    }
    this.resendCooldown.set(0);
  }
}
