import { Component, inject, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import {
  AbstractControl, FormBuilder, ReactiveFormsModule,
  ValidationErrors, ValidatorFn, Validators,
} from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { Button } from 'primeng/button';
import { InputText } from 'primeng/inputtext';
import { Message } from 'primeng/message';
import { Password } from 'primeng/password';
import {
  missingPasswordMessage,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  PASSWORD_STRENGTH_PATTERN,
} from '@core/config/clinic.constants';
import {
  ClinicAffiliation,
  RegisterResponse,
  VerificationChannel,
} from '@core/models';
import { AuthService } from '@core/services';
import {
  getErrorMessage,
  normalizePhMobile,
  phMobileValidator,
  toPhLocalDigits,
} from '@core/utils';
import {
  AffiliationOption,
  AffiliationSelectorComponent,
  AuthBrandComponent,
  AuthCardComponent,
  VerificationChannelSelectorComponent,
} from '@shared/ui';

// Password and name validation constraints
const MAX_NAME_LENGTH = 50;
const MAX_EMAIL_LENGTH = 100;
const NAME_PATTERN = /^[a-zA-ZÀ-ÿ\s'-]+$/;
const OPTIONAL_NAME_PATTERN = /^[a-zA-ZÀ-ÿ\s'-]*$/;
const ALLOWED_EMAIL_PATTERN = /^[a-zA-Z0-9._%+-]+@dlsud\.edu\.ph$/i;

const passwordsMatch: ValidatorFn = (group: AbstractControl): ValidationErrors | null => {
  const password: unknown = group.get('password')?.value;
  const confirm: unknown = group.get('confirmPassword')?.value;
  return password === confirm ? null : { passwordMismatch: true };
};

@Component({
  selector: 'app-register',
  standalone: true,
  imports: [
    ReactiveFormsModule, RouterLink, Button, InputText, Message, Password,
    AuthBrandComponent, AuthCardComponent, AffiliationSelectorComponent,
    VerificationChannelSelectorComponent,
  ],
  templateUrl: './register.component.html',
  styleUrls: ['../auth-form.scss', './register.component.scss'],
})
export class RegisterComponent {
  private readonly fb: FormBuilder = inject(FormBuilder);
  private readonly authService: AuthService = inject(AuthService);
  private readonly router: Router = inject(Router);

  readonly missingPasswordMessage = missingPasswordMessage;
  readonly loading = signal<boolean>(false);
  readonly errorMessage = signal<string | null>(null);

  readonly affiliationOptions: AffiliationOption[] = [
    { label: 'Student', value: ClinicAffiliation.STUDENT },
    { label: 'Faculty', value: ClinicAffiliation.FACULTY },
  ];

  readonly form = this.fb.nonNullable.group(
    {
      firstName: [
        '',
        {
          validators: [
            Validators.required,
            Validators.maxLength(MAX_NAME_LENGTH),
            Validators.pattern(NAME_PATTERN),
          ],
        },
      ],
      middleName: [
        '',
        {
          validators: [
            Validators.maxLength(MAX_NAME_LENGTH),
            Validators.pattern(OPTIONAL_NAME_PATTERN),
          ],
        },
      ],
      lastName: [
        '',
        {
          validators: [
            Validators.required,
            Validators.maxLength(MAX_NAME_LENGTH),
            Validators.pattern(NAME_PATTERN),
          ],
        },
      ],
      email: [
        '',
        {
          validators: [
            Validators.required,
            Validators.pattern(ALLOWED_EMAIL_PATTERN),
            Validators.maxLength(MAX_EMAIL_LENGTH),
          ],
        },
      ],
      phoneNumber: [
        '',
        {
          validators: [
            Validators.required,
            phMobileValidator,
            Validators.maxLength(30),
          ],
        },
      ],
      password: [
        '',
        {
          validators: [
            Validators.required,
            Validators.minLength(PASSWORD_MIN_LENGTH),
            Validators.maxLength(PASSWORD_MAX_LENGTH),
            Validators.pattern(PASSWORD_STRENGTH_PATTERN),
          ],
        },
      ],
      confirmPassword: [
        '',
        {
          validators: [
            Validators.required,
            Validators.maxLength(PASSWORD_MAX_LENGTH),
          ],
        },
      ],
      affiliation: this.fb.nonNullable.control<ClinicAffiliation>(ClinicAffiliation.STUDENT),
      verificationChannel: this.fb.nonNullable.control<VerificationChannel>(
        VerificationChannel.EMAIL,
      ),
    },
    { validators: [passwordsMatch] },
  );

  showError(
    controlName:
      | 'firstName'
      | 'middleName'
      | 'lastName'
      | 'email'
      | 'phoneNumber'
      | 'password'
      | 'confirmPassword',
  ): boolean {
    const control = this.form.controls[controlName];
    return control.invalid && (control.touched || control.dirty);
  }

  // The field shows a fixed +63, so it takes only the 10 digits that follow.
  onPhoneInput(event: Event): void {
    const input = event.target as HTMLInputElement;
    const digits = toPhLocalDigits(input.value);
    input.value = digits;

    const control = this.form.controls.phoneNumber;
    control.setValue(digits ? `+63${digits}` : '');
    control.markAsDirty();
  }

  showMismatch(): boolean {
    const confirm = this.form.controls.confirmPassword;
    return this.form.hasError('passwordMismatch') && (confirm.touched || confirm.dirty);
  }

  onSubmit(): void {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    const {
      firstName,
      middleName,
      lastName,
      email,
      phoneNumber,
      password,
      affiliation,
      verificationChannel,
    } = this.form.getRawValue();
    const fullName = [firstName.trim(), middleName.trim(), lastName.trim()]
      .filter(Boolean)
      .join(' ');

    this.loading.set(true);
    this.errorMessage.set(null);

    this.authService
      .register({
        fullName,
        email,
        phoneNumber: normalizePhMobile(phoneNumber),
        password,
        affiliation,
        verificationChannel,
      })
      .subscribe({
      next: (_response: RegisterResponse): void => {
        this.loading.set(false);
        void this.router.navigate(['/verify-email'], {
          queryParams: {
            email: email.trim().toLowerCase(),
            channel: verificationChannel,
            sent: '1',
          },
        });
      },
      error: (error: HttpErrorResponse): void => {
        this.loading.set(false);
        this.errorMessage.set(getErrorMessage(error, 'Registration failed. Please try again.'));
      },
    });
  }
}
