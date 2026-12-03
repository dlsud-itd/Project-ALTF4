import { Component, OnInit, inject, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Button } from 'primeng/button';
import { InputText } from 'primeng/inputtext';
import { Message } from 'primeng/message';
import { Password } from 'primeng/password';
import { ClinicAffiliation, LoginResponse } from '@core/models';
import { AuthService, MaintenanceService } from '@core/services';
import {
  getErrorMessage,
  getHomeRoute,
  getSafeReturnUrl,
} from '@core/utils';
import {
  AuthBrandComponent,
  AuthCardComponent,
} from '@shared/ui';

// Component handling user credentials input, sign-in authentication, and role-based redirection.
@Component({
  selector: 'app-login',
  standalone: true,
  imports: [
    ReactiveFormsModule,
    RouterLink,
    Button,
    InputText,
    Message,
    Password,
    AuthBrandComponent,
    AuthCardComponent,
  ],
  templateUrl: './login.component.html',
  styleUrls: ['../auth-form.scss'],
})
export class LoginComponent implements OnInit {
  private readonly fb: FormBuilder = inject(FormBuilder);
  private readonly authService: AuthService = inject(AuthService);
  private readonly maintenanceService: MaintenanceService =
    inject(MaintenanceService);
  private readonly router: Router = inject(Router);
  private readonly route: ActivatedRoute = inject(ActivatedRoute);

  readonly loading = signal<boolean>(false);
  readonly resendingVerification = signal<boolean>(false);
  readonly errorMessage = signal<string | null>(null);
  readonly infoMessage = signal<string | null>(null);
  readonly unverifiedEmail = signal<string | null>(null);
  readonly maintenanceActive = this.maintenanceService.isMaintenanceMode;

  ngOnInit(): void {
    this.maintenanceService.checkStatus().subscribe();
  }
  readonly justRegistered = this.route.snapshot.queryParamMap.has('registered');
  readonly emailVerifiedSuccess = this.route.snapshot.queryParamMap.get('verified') === 'success';
  readonly passwordResetSuccess = this.route.snapshot.queryParamMap.get('reset') === 'success';
  readonly accountInactive = this.route.snapshot.queryParamMap.get('error') === 'inactive';
  readonly sessionTimedOut = this.route.snapshot.queryParamMap.get('reason') === 'timeout';
  readonly sessionTerminated = this.route.snapshot.queryParamMap.get('reason') === 'session_terminated';

  readonly form = this.fb.nonNullable.group({
    email: ['', { validators: [Validators.required, Validators.email] }],
    password: ['', { validators: [Validators.required] }],
    affiliation: this.fb.nonNullable.control<ClinicAffiliation>(ClinicAffiliation.STUDENT),
  });

  // Checks whether a specific form control is invalid and has been touched or modified by the user.
  showError(controlName: 'email' | 'password'): boolean {
    const control = this.form.controls[controlName];
    return control.invalid && (control.touched || control.dirty);
  }

  // Validates form inputs, dispatches sign-in request to AuthService, and navigates to the destination route.
  onSubmit(): void {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    const { email, password } = this.form.getRawValue();
    this.loading.set(true);
    this.errorMessage.set(null);
    this.infoMessage.set(null);
    this.unverifiedEmail.set(null);

    this.authService.login({ email, password }).subscribe({
      next: (response: LoginResponse): void => {
        this.loading.set(false);
                const returnUrl: string | null = getSafeReturnUrl(
          this.route.snapshot.queryParamMap.get('returnUrl'),
        );
        void this.router.navigateByUrl(
          returnUrl ?? getHomeRoute(response.role),
        );
      },
      error: (error: HttpErrorResponse): void => {
        this.loading.set(false);
        const body = error.error as { code?: string } | null | undefined;
        if (body?.code === 'EMAIL_NOT_VERIFIED') {
          this.unverifiedEmail.set(email.trim().toLowerCase());
        } else if (body?.code === 'MAINTENANCE_MODE') {
          this.maintenanceService.setLocalStatus(true);
        }
        this.errorMessage.set(getErrorMessage(error, 'Sign in failed. Please try again.'));
      },
    });
  }

  onResendVerification(): void {
    const email = this.unverifiedEmail();
    if (!email || this.resendingVerification()) {
      return;
    }

    this.resendingVerification.set(true);
    this.errorMessage.set(null);
    this.infoMessage.set(null);

    this.authService.resendVerification({ email }).subscribe({
      next: (): void => {
        this.resendingVerification.set(false);
        void this.router.navigate(['/verify-email'], {
          queryParams: { email, sent: '1' },
        });
      },
      error: (error: HttpErrorResponse): void => {
        this.resendingVerification.set(false);
        this.errorMessage.set(
          getErrorMessage(error, 'Unable to resend verification email right now.'),
        );
      },
    });
  }
}
