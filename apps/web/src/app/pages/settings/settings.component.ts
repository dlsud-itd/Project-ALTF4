import {
  Component,
  DestroyRef,
  OnInit,
  computed,
  inject,
  signal,
  WritableSignal,
} from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  AbstractControl,
  FormBuilder,
  FormControl,
  ReactiveFormsModule,
  ValidationErrors,
  Validators,
} from '@angular/forms';
import { interval } from 'rxjs';
import { Button } from 'primeng/button';
import { InputText } from 'primeng/inputtext';
import { Message } from 'primeng/message';
import { Password } from 'primeng/password';
import { Tag } from 'primeng/tag';
import { ToggleSwitch, ToggleSwitchChangeEvent } from 'primeng/toggleswitch';
import {
  AdminService,
  AppConfirmService,
  AuthService,
  MaintenanceService,
  SettingsService,
} from '@core/services';
import {
  getErrorMessage,
  normalizePhMobile,
  phMobileValidator,
  toPhLocalDigits,
} from '@core/utils';
import {
  LoadingSkeletonComponent,
  NoticeComponent,
  NoticeVariant,
} from '@shared/ui';
import { ClinicHoursCardComponent } from './clinic-hours-card.component';

type PhoneStep = 'IDLE' | 'REQUEST' | 'VERIFY';
type PasswordStep = 'IDLE' | 'VERIFY' | 'RESET';

type SettingsSection = 'profile' | 'security' | 'notifications' | 'clinic';

const SECTIONS: readonly {
  id: SettingsSection;
  label: string;
  hint: string;
  icon: string;
}[] = [
  { id: 'profile', label: 'Profile', hint: 'Name and account details', icon: 'pi-user' },
  { id: 'security', label: 'Security', hint: 'Mobile number and password', icon: 'pi-shield' },
  { id: 'notifications', label: 'Notifications', hint: 'Alert channels', icon: 'pi-bell' },
  { id: 'clinic', label: 'Clinic', hint: 'Hours and maintenance', icon: 'pi-building' },
];

const OTP_PATTERN = /^\d{6}$/;
// The server's "wait before requesting another code" reply.
const WAIT_PATTERN = /wait (\d+) seconds?/i;

function notBlank(control: AbstractControl<string>): ValidationErrors | null {
  return control.value.trim().length > 0 ? null : { required: true };
}

// The field shows +63, so the person types only the 10 digits after it.
function withTrunkPrefix(value: string): string {
  return /^9\d{9}$/.test(value) ? `0${value}` : value;
}

function prefixedMobileValidator(
  control: AbstractControl<string>,
): ValidationErrors | null {
  return phMobileValidator({
    value: withTrunkPrefix(control.value),
  } as AbstractControl);
}

function passwordMatchValidator(
  group: AbstractControl,
): ValidationErrors | null {
  const newPassword = group.get('newPassword')?.value as string | undefined;
  const confirmPassword = group.get('confirmPassword')?.value as
    | string
    | undefined;
  if (!newPassword || !confirmPassword) {
    return null;
  }
  return newPassword === confirmPassword ? null : { passwordMismatch: true };
}

@Component({
  selector: 'app-settings',
  standalone: true,
  imports: [
    ReactiveFormsModule,
    Button,
    InputText,
    Message,
    Password,
    Tag,
    ToggleSwitch,
    LoadingSkeletonComponent,
    NoticeComponent,
    ClinicHoursCardComponent,
  ],
  templateUrl: './settings.component.html',
  styleUrl: './settings.component.scss',
})
export class SettingsComponent implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly destroyRef = inject(DestroyRef);
  private readonly authService = inject(AuthService);
  private readonly settingsService = inject(SettingsService);
  private readonly adminService = inject(AdminService);
  private readonly maintenanceService = inject(MaintenanceService);
  private readonly confirmService = inject(AppConfirmService);

  readonly user = this.authService.currentUser;
  readonly isLoading = signal<boolean>(true);
  readonly notice = signal<{
    message: string;
    variant: NoticeVariant;
  } | null>(null);

  readonly isAdmin = computed(
    (): boolean => this.user()?.role?.toUpperCase() === 'ADMIN',
  );
  readonly isPatient = computed(
    (): boolean => this.user()?.role?.toUpperCase() === 'PATIENT',
  );

  readonly activeSection = signal<SettingsSection>('profile');
  // Clinic controls are for administrators only.
  readonly sections = computed(() =>
    SECTIONS.filter((section) => section.id !== 'clinic' || this.isAdmin()),
  );

  readonly userInitial = computed((): string => {
    const name = this.user()?.fullName?.trim();
    return name ? name.charAt(0).toUpperCase() : 'U';
  });

  readonly formattedAffiliation = computed((): string => {
    const raw = this.user()?.affiliation?.trim();
    if (!raw) {
      return 'Student';
    }
    return raw.charAt(0).toUpperCase() + raw.slice(1).toLowerCase();
  });

  readonly formattedRole = computed((): string => {
    const raw = this.user()?.role?.trim();
    if (!raw) {
      return 'Patient';
    }
    return raw.charAt(0).toUpperCase() + raw.slice(1).toLowerCase();
  });

  readonly externalLabel = computed((): string =>
    this.isPatient() ? 'Email & SMS Notifications' : 'Email Notifications',
  );

  readonly externalDescription = computed((): string =>
    this.isPatient()
      ? 'Receive appointment confirmations, reminders, and queue call alerts by email and SMS.'
      : 'Receive appointment and queue operation alerts by email.',
  );

  // Profile details form
  readonly displayNameDraft = signal<string>('');
  readonly isSavingProfile = signal<boolean>(false);
  readonly profileForm = this.fb.nonNullable.group({
    fullName: ['', [notBlank, Validators.maxLength(150)]],
  });

  readonly canSaveProfile = computed((): boolean => {
    const draft = this.displayNameDraft().trim();
    const current = (this.user()?.fullName ?? '').trim();
    return (
      !this.isSavingProfile() &&
      draft.length > 0 &&
      draft.length <= 150 &&
      draft !== current
    );
  });

  // Notification preferences
  readonly isSavingInApp = signal<boolean>(false);
  readonly isSavingExternal = signal<boolean>(false);
  readonly inAppControl = this.fb.nonNullable.control<boolean>(true);
  readonly externalControl = this.fb.nonNullable.control<boolean>(true);

  // Phone number change via SMS OTP
  readonly phoneStep = signal<PhoneStep>('IDLE');
  readonly phoneLoading = signal<boolean>(false);
  readonly phoneRemoving = signal<boolean>(false);
  readonly phoneError = signal<string | null>(null);
  readonly phoneCooldown = signal<number>(0);
  readonly maskedTargetPhone = signal<string>('');
  private pendingNewPhone = '';

  readonly phoneRequestForm = this.fb.nonNullable.group({
    newPhoneNumber: ['', [Validators.required, prefixedMobileValidator]],
  });
  readonly phoneVerifyForm = this.fb.nonNullable.group({
    otp: ['', [Validators.required, Validators.pattern(OTP_PATTERN)]],
  });

  // Password change via Email OTP
  readonly passwordStep = signal<PasswordStep>('IDLE');
  readonly passwordLoading = signal<boolean>(false);
  readonly passwordError = signal<string | null>(null);
  readonly passwordCooldown = signal<number>(0);
  private verifiedResetToken = '';

  readonly passwordVerifyForm = this.fb.nonNullable.group({
    otp: ['', [Validators.required, Validators.pattern(OTP_PATTERN)]],
  });
  readonly passwordResetForm = this.fb.nonNullable.group(
    {
      newPassword: [
        '',
        [Validators.required, Validators.minLength(6), notBlank, Validators.maxLength(100)],
      ],
      confirmPassword: ['', [Validators.required, Validators.maxLength(100)]],
    },
    { validators: [passwordMatchValidator] },
  );

  // Admin maintenance mode
  readonly maintenanceMode = this.maintenanceService.isMaintenanceMode;
  readonly isSavingMaintenance = signal<boolean>(false);
  readonly maintenanceControl = this.fb.nonNullable.control<boolean>(false);

  ngOnInit(): void {
    this.syncControlsFromUser();

    this.profileForm.controls.fullName.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((val) => this.displayNameDraft.set(val));

    interval(1000)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        if (this.phoneCooldown() > 0) {
          this.phoneCooldown.update((n) => Math.max(0, n - 1));
        }
        if (this.passwordCooldown() > 0) {
          this.passwordCooldown.update((n) => Math.max(0, n - 1));
        }
      });

    this.settingsService.loadProfile().subscribe({
      next: () => {
        this.syncControlsFromUser();
        this.isLoading.set(false);
      },
      error: () => {
        this.syncControlsFromUser();
        this.isLoading.set(false);
      },
    });

    if (this.isAdmin()) {
      this.maintenanceService.checkStatus().subscribe((enabled) => {
        this.maintenanceControl.setValue(enabled, { emitEvent: false });
      });
    }
  }

  onSaveProfile(): void {
    if (this.profileForm.invalid) {
      this.profileForm.markAllAsTouched();
      return;
    }

    const trimmedName = this.profileForm.controls.fullName.value.trim();
    if (!trimmedName || trimmedName === (this.user()?.fullName ?? '').trim()) {
      return;
    }

    this.isSavingProfile.set(true);
    this.notice.set(null);

    this.settingsService.updateDisplayName({ fullName: trimmedName }).subscribe({
      next: (res) => {
        this.isSavingProfile.set(false);
        this.profileForm.controls.fullName.setValue(res.fullName, {
          emitEvent: true,
        });
        this.notice.set({
          message: res.message || 'Profile details saved successfully.',
          variant: NoticeVariant.SUCCESS,
        });
      },
      error: (err: HttpErrorResponse) => {
        this.isSavingProfile.set(false);
        this.notice.set({
          message: getErrorMessage(err, 'Failed to save profile details.'),
          variant: NoticeVariant.ERROR,
        });
      },
    });
  }

  // Phone change via SMS OTP
  openPhoneChange(): void {
    this.phoneError.set(null);
    // Starts from the current number, ready to be edited.
    const current = this.user()?.phoneNumber;
    this.phoneRequestForm.reset({
      newPhoneNumber: current ? normalizePhMobile(current).replace(/^\+63/, '') : '',
    });
    this.phoneVerifyForm.reset({ otp: '' });
    this.phoneStep.set('REQUEST');
  }

  cancelPhoneChange(): void {
    this.phoneStep.set('IDLE');
    this.phoneError.set(null);
    this.pendingNewPhone = '';
    this.maskedTargetPhone.set('');
  }

  selectText(event: Event): void {
    (event.target as HTMLInputElement).select();
  }

  // The field shows +63, so it keeps only the digits that follow.
  onPhoneInput(event: Event): void {
    const input = event.target as HTMLInputElement;
    const digits = toPhLocalDigits(input.value);
    input.value = digits;
    this.phoneRequestForm.controls.newPhoneNumber.setValue(digits);
  }

  // Letters and symbols never reach a code field.
  onCodeInput(event: Event, control: FormControl<string>): void {
    const input = event.target as HTMLInputElement;
    const digits = input.value.replace(/\D/g, '').slice(0, 6);
    input.value = digits;
    control.setValue(digits);
    control.markAsDirty();
  }

  // A "please wait" reply only starts the countdown shown on the button;
  // any other failure is returned to be shown as an error.
  private errorOrCountdown(
    message: string,
    cooldown: WritableSignal<number>,
  ): string | null {
    const wait = WAIT_PATTERN.exec(message);
    if (!wait) return message;
    cooldown.set(Number(wait[1]));
    return null;
  }

  onRequestPhoneOtp(resend = false): void {
    const rawTarget = resend
      ? this.pendingNewPhone
      : this.phoneRequestForm.controls.newPhoneNumber.value;

    if (!resend && this.phoneRequestForm.invalid) {
      this.phoneRequestForm.markAllAsTouched();
      return;
    }

    const normalized = normalizePhMobile(withTrunkPrefix(rawTarget));
    const currentNormalized = this.user()?.phoneNumber
      ? normalizePhMobile(this.user()!.phoneNumber!)
      : '';
    if (normalized === currentNormalized) {
      this.phoneError.set(
        'Please enter a new mobile number different from your current one.',
      );
      return;
    }

    this.phoneLoading.set(true);
    this.phoneError.set(null);

    this.settingsService.requestPhoneChangeOtp(normalized).subscribe({
      next: (res) => {
        this.phoneLoading.set(false);
        this.pendingNewPhone = normalized;
        this.maskedTargetPhone.set(res.maskedPhoneNumber);
        this.phoneCooldown.set(res.cooldownSeconds);
        this.phoneVerifyForm.reset({ otp: '' });
        this.phoneStep.set('VERIFY');
      },
      error: (err: HttpErrorResponse) => {
        this.phoneLoading.set(false);
        const message = getErrorMessage(err, 'Could not send SMS verification code.');
        this.phoneError.set(this.errorOrCountdown(message, this.phoneCooldown));
      },
    });
  }

  onVerifyPhoneOtp(): void {
    if (this.phoneVerifyForm.invalid) {
      this.phoneVerifyForm.markAllAsTouched();
      return;
    }

    this.phoneLoading.set(true);
    this.phoneError.set(null);
    const otp = this.phoneVerifyForm.controls.otp.value.trim();

    this.settingsService
      .verifyPhoneChangeOtp(this.pendingNewPhone, otp)
      .subscribe({
        next: (res) => {
          this.phoneLoading.set(false);
          this.phoneStep.set('IDLE');
          this.pendingNewPhone = '';
          this.maskedTargetPhone.set('');
          this.notice.set({
            message:
              res.message || 'Phone number verified and updated successfully.',
            variant: NoticeVariant.SUCCESS,
          });
        },
        error: (err: HttpErrorResponse) => {
          this.phoneLoading.set(false);
          this.phoneError.set(
            getErrorMessage(err, 'Invalid or expired verification code.'),
          );
        },
      });
  }

  onRemovePhoneNumber(): void {
    if (!this.user()?.phoneNumber || this.phoneRemoving()) {
      return;
    }

    this.confirmService.confirmDestructive({
      header: 'Remove Mobile Number',
      message:
        'Remove your mobile number? You will no longer receive SMS notifications.',
      acceptLabel: 'Remove Number',
      rejectLabel: 'Keep Number',
      accept: () => {
        this.phoneRemoving.set(true);
        this.phoneError.set(null);
        this.notice.set(null);

        this.settingsService.removePhoneNumber().subscribe({
          next: (res) => {
            this.phoneRemoving.set(false);
            this.notice.set({
              message: res.message || 'Mobile number removed successfully.',
              variant: NoticeVariant.SUCCESS,
            });
          },
          error: (err: HttpErrorResponse) => {
            this.phoneRemoving.set(false);
            this.phoneError.set(
              getErrorMessage(err, 'Could not remove your mobile number.'),
            );
          },
        });
      },
    });
  }

  // Password change via Email OTP
  onRequestPasswordOtp(): void {
    this.passwordLoading.set(true);
    this.passwordError.set(null);

    this.settingsService.requestPasswordChangeOtp().subscribe({
      next: (res) => {
        this.passwordLoading.set(false);
        this.passwordCooldown.set(res.cooldownSeconds);
        this.passwordVerifyForm.reset({ otp: '' });
        this.passwordStep.set('VERIFY');
      },
      error: (err: HttpErrorResponse) => {
        this.passwordLoading.set(false);
        const message = getErrorMessage(err, 'Unable to send verification code to your email.');
        this.passwordError.set(this.errorOrCountdown(message, this.passwordCooldown));
      },
    });
  }

  onVerifyPasswordOtp(): void {
    if (this.passwordVerifyForm.invalid) {
      this.passwordVerifyForm.markAllAsTouched();
      return;
    }

    this.passwordLoading.set(true);
    this.passwordError.set(null);
    const otp = this.passwordVerifyForm.controls.otp.value.trim();

    this.settingsService.verifyPasswordChangeOtp(otp).subscribe({
      next: (res) => {
        this.passwordLoading.set(false);
        this.verifiedResetToken = res.resetToken;
        this.passwordResetForm.reset({ newPassword: '', confirmPassword: '' });
        this.passwordStep.set('RESET');
      },
      error: (err: HttpErrorResponse) => {
        this.passwordLoading.set(false);
        this.passwordError.set(
          getErrorMessage(err, 'Invalid or expired email verification code.'),
        );
      },
    });
  }

  onConfirmPasswordChange(): void {
    if (this.passwordResetForm.invalid || !this.verifiedResetToken) {
      this.passwordResetForm.markAllAsTouched();
      return;
    }

    const { newPassword, confirmPassword } =
      this.passwordResetForm.getRawValue();
    this.passwordLoading.set(true);
    this.passwordError.set(null);

    this.settingsService
      .confirmPasswordChange({
        resetToken: this.verifiedResetToken,
        newPassword,
        confirmPassword,
      })
      .subscribe({
        next: (res) => {
          this.passwordLoading.set(false);
          this.verifiedResetToken = '';
          this.passwordStep.set('IDLE');
          this.passwordResetForm.reset({
            newPassword: '',
            confirmPassword: '',
          });
          this.notice.set({
            message: res.message || 'Password updated successfully.',
            variant: NoticeVariant.SUCCESS,
          });
        },
        error: (err: HttpErrorResponse) => {
          this.passwordLoading.set(false);
          this.passwordError.set(
            getErrorMessage(err, 'Failed to update password. Please try again.'),
          );
        },
      });
  }

  cancelPasswordChange(): void {
    this.passwordStep.set('IDLE');
    this.passwordError.set(null);
    this.verifiedResetToken = '';
    this.passwordVerifyForm.reset({ otp: '' });
    this.passwordResetForm.reset({ newPassword: '', confirmPassword: '' });
  }

  // Notification preference toggles (auto-save)
  onInAppToggle(event: ToggleSwitchChangeEvent): void {
    const nextValue = Boolean(event.checked);
    const previousValue = !nextValue;
    this.isSavingInApp.set(true);
    this.notice.set(null);

    this.settingsService
      .updatePreferences({ inAppNotificationsEnabled: nextValue })
      .subscribe({
        next: () => {
          this.isSavingInApp.set(false);
          this.notice.set({
            message: nextValue
              ? 'In-app notifications enabled.'
              : 'In-app notifications turned off.',
            variant: NoticeVariant.SUCCESS,
          });
        },
        error: (err: HttpErrorResponse) => {
          this.isSavingInApp.set(false);
          this.inAppControl.setValue(previousValue, { emitEvent: false });
          this.notice.set({
            message: getErrorMessage(
              err,
              'Failed to update notification preferences.',
            ),
            variant: NoticeVariant.ERROR,
          });
        },
      });
  }

  onExternalToggle(event: ToggleSwitchChangeEvent): void {
    const nextValue = Boolean(event.checked);
    const previousValue = !nextValue;
    this.isSavingExternal.set(true);
    this.notice.set(null);

    this.settingsService
      .updatePreferences({ externalNotificationsEnabled: nextValue })
      .subscribe({
        next: () => {
          this.isSavingExternal.set(false);
          this.notice.set({
            message: nextValue
              ? `${this.externalLabel()} enabled.`
              : `${this.externalLabel()} turned off. Verification codes will still be sent.`,
            variant: NoticeVariant.SUCCESS,
          });
        },
        error: (err: HttpErrorResponse) => {
          this.isSavingExternal.set(false);
          this.externalControl.setValue(previousValue, { emitEvent: false });
          this.notice.set({
            message: getErrorMessage(
              err,
              'Failed to update notification preferences.',
            ),
            variant: NoticeVariant.ERROR,
          });
        },
      });
  }

  // Admin maintenance mode toggle
  onMaintenanceToggle(event: ToggleSwitchChangeEvent): void {
    const nextValue = Boolean(event.checked);
    if (nextValue) {
      this.maintenanceControl.setValue(false, { emitEvent: false });
      this.confirmService.confirmWarning({
        header: 'Enable Maintenance Mode',
        message:
          'Active Patient and Staff sessions will be locked out immediately and blocked from signing in until you turn Maintenance Mode off. Administrator accounts keep full access.',
        icon: 'pi pi-exclamation-triangle',
        acceptLabel: 'Enable Maintenance Mode',
        accept: () => this.applyMaintenanceMode(true),
        reject: () =>
          this.maintenanceControl.setValue(false, { emitEvent: false }),
      });
      return;
    }

    this.applyMaintenanceMode(false);
  }

  private applyMaintenanceMode(enabled: boolean): void {
    this.isSavingMaintenance.set(true);
    this.notice.set(null);

    this.adminService.setMaintenanceMode(enabled).subscribe({
      next: (res) => {
        this.isSavingMaintenance.set(false);
        this.maintenanceControl.setValue(Boolean(res.maintenanceMode), {
          emitEvent: false,
        });
        this.notice.set({
          message: res.message,
          variant: res.maintenanceMode ? NoticeVariant.WARNING : NoticeVariant.SUCCESS,
        });
      },
      error: (err: HttpErrorResponse) => {
        this.isSavingMaintenance.set(false);
        this.maintenanceControl.setValue(!enabled, { emitEvent: false });
        this.notice.set({
          message: getErrorMessage(err, 'Failed to update maintenance mode.'),
          variant: NoticeVariant.ERROR,
        });
      },
    });
  }

  private syncControlsFromUser(): void {
    const u = this.user();
    if (!u) {
      return;
    }
    this.profileForm.controls.fullName.setValue(u.fullName ?? '', {
      emitEvent: false,
    });
    this.displayNameDraft.set(u.fullName ?? '');
    this.inAppControl.setValue(u.inAppNotificationsEnabled ?? true, {
      emitEvent: false,
    });
    this.externalControl.setValue(u.externalNotificationsEnabled ?? true, {
      emitEvent: false,
    });
    if (u.role?.toUpperCase() === 'ADMIN') {
      this.maintenanceControl.setValue(this.maintenanceMode(), {
        emitEvent: false,
      });
    }
  }
}
