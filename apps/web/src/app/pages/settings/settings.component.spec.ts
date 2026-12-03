import {
  ComponentFixture,
  TestBed,
  discardPeriodicTasks,
  fakeAsync,
  tick,
} from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { ConfirmationService } from 'primeng/api';
import {
  ApiConfigService,
  AppConfirmService,
  AuthService,
  MaintenanceService,
} from '@core/services';
import { SettingsComponent } from './settings.component';

describe('SettingsComponent', () => {
  let component: SettingsComponent;
  let fixture: ComponentFixture<SettingsComponent>;
  let http: HttpTestingController;
  let apiUrl: string;
  let authService: AuthService;
  let confirmService: AppConfirmService;

  const baseProfile = {
    id: 5,
    fullName: 'Juan Dela Cruz',
    email: 'juan@dlsud.edu.ph',
    phoneNumber: '+639171234567',
    affiliation: 'student',
    role: 'patient',
    isActive: true,
    inAppNotificationsEnabled: true,
    externalNotificationsEnabled: true,
  };

  function setup(profile = baseProfile, maintenanceMode = false): void {
    TestBed.configureTestingModule({
      imports: [SettingsComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideNoopAnimations(),
        ConfirmationService,
      ],
    });

    authService = TestBed.inject(AuthService);
    confirmService = TestBed.inject(AppConfirmService);
    authService.currentUser.set({ ...profile });
    apiUrl = TestBed.inject(ApiConfigService).apiUrl;
    http = TestBed.inject(HttpTestingController);

    fixture = TestBed.createComponent(SettingsComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();

    http.expectOne(`${apiUrl}/users/me`).flush(profile);
    if (profile.role.toUpperCase() === 'ADMIN') {
      http.expectOne(`${apiUrl}/system/status`).flush({ maintenanceMode });
    }
    fixture.detectChanges();
  }

  afterEach(() => {
    http.verify();
    localStorage.clear();
  });

  it('displays editable display name, Save button, and read-only affiliation', () => {
    setup();
    const el = fixture.nativeElement as HTMLElement;

    const affiliationInput = el.querySelector<HTMLInputElement>(
      '#settings-affiliation',
    );
    expect(affiliationInput?.value).toBe('Student');
    expect(affiliationInput?.hasAttribute('readonly')).toBeTrue();

    const saveBtn = Array.from(el.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Save'),
    );
    expect(saveBtn).toBeTruthy();
    expect(saveBtn?.disabled).toBeTrue();
  });

  it('saves updated display name via PATCH /users/me', () => {
    setup();
    component.profileForm.controls.fullName.setValue('Juan Updated');
    fixture.detectChanges();

    expect(component.canSaveProfile()).toBeTrue();
    component.onSaveProfile();

    const req = http.expectOne(`${apiUrl}/users/me`);
    expect(req.request.method).toBe('PATCH');
    expect(req.request.body).toEqual({ fullName: 'Juan Updated' });
    req.flush({ ...baseProfile, fullName: 'Juan Updated' });

    expect(authService.currentUser()?.fullName).toBe('Juan Updated');
  });

  it('executes SMS phone number verification and updates saved phone number', () => {
    setup();
    component.openPhoneChange();
    component.phoneRequestForm.controls.newPhoneNumber.setValue('09172223333');
    component.onRequestPhoneOtp();

    const requestOtp = http.expectOne(`${apiUrl}/users/me/phone/request-otp`);
    expect(requestOtp.request.body).toEqual({ newPhoneNumber: '+639172223333' });
    requestOtp.flush({
      message: 'Code sent',
      cooldownSeconds: 60,
      maskedPhoneNumber: '+63917***3333',
    });

    expect(component.phoneStep()).toBe('VERIFY');

    component.phoneVerifyForm.controls.otp.setValue('123456');
    component.onVerifyPhoneOtp();

    const verifyOtp = http.expectOne(`${apiUrl}/users/me/phone/verify`);
    expect(verifyOtp.request.body).toEqual({
      newPhoneNumber: '+639172223333',
      otp: '123456',
    });
    verifyOtp.flush({ ...baseProfile, phoneNumber: '+639172223333' });

    expect(component.phoneStep()).toBe('IDLE');
    expect(authService.currentUser()?.phoneNumber).toBe('+639172223333');
  });

  it('takes the digits after +63 for a new mobile number', () => {
    setup();
    component.openPhoneChange();
    fixture.detectChanges();
    const input = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>(
      '#settings-new-phone',
    )!;

    for (const typed of ['9172223333', '09172223333', '+63 917 222 3333']) {
      input.value = typed;
      input.dispatchEvent(new Event('input'));
      expect(component.phoneRequestForm.controls.newPhoneNumber.value).toBe('9172223333');
    }
    expect(component.phoneRequestForm.valid).toBeTrue();

    component.onRequestPhoneOtp();
    const request = http.expectOne(`${apiUrl}/users/me/phone/request-otp`);
    expect(request.request.body).toEqual({ newPhoneNumber: '+639172223333' });
    request.flush({ message: 'Code sent', cooldownSeconds: 60, maskedPhoneNumber: '+63917***3333' });
  });

  it('turns a please-wait reply into a countdown on a disabled button', fakeAsync(() => {
    setup();
    component.onRequestPasswordOtp();
    http.expectOne(`${apiUrl}/users/me/password/request-otp`).flush(
      { message: 'Please wait 2 seconds before requesting another code.' },
      { status: 429, statusText: 'Too Many Requests' },
    );
    fixture.detectChanges();
    const button = (): HTMLButtonElement =>
      Array.from(
        (fixture.nativeElement as HTMLElement).querySelectorAll('button'),
      ).find((item) => item.textContent?.includes('Change Password via Email'))!;
    expect(component.passwordError()).toBeNull();
    expect(button().disabled).toBeTrue();
    expect(button().textContent).toContain('(2s)');

    component.ngOnInit();
    http.expectOne(`${apiUrl}/users/me`).flush(baseProfile);
    tick(2000);
    fixture.detectChanges();
    expect(button().disabled).toBeFalse();
    discardPeriodicTasks();
  }));

  it('keeps letters out of a code field', () => {
    setup();
    const input = document.createElement('input');
    input.value = '12ab34';
    component.onCodeInput(
      { target: input } as unknown as Event,
      component.passwordVerifyForm.controls.otp,
    );
    expect(component.passwordVerifyForm.controls.otp.value).toBe('1234');
  });

  it('executes Email OTP password change flow and stores refreshed token', () => {
    setup();
    component.onRequestPasswordOtp();

    const reqOtp = http.expectOne(`${apiUrl}/users/me/password/request-otp`);
    expect(reqOtp.request.method).toBe('POST');
    reqOtp.flush({ message: 'Sent', cooldownSeconds: 60 });
    expect(component.passwordStep()).toBe('VERIFY');

    component.passwordVerifyForm.controls.otp.setValue('654321');
    component.onVerifyPasswordOtp();

    const verifyReq = http.expectOne(`${apiUrl}/users/me/password/verify-otp`);
    expect(verifyReq.request.body).toEqual({ otp: '654321' });
    verifyReq.flush({ message: 'Confirmed', resetToken: 'proof-token' });
    expect(component.passwordStep()).toBe('RESET');

    component.passwordResetForm.patchValue({
      newPassword: 'NewPassword123!',
      confirmPassword: 'NewPassword123!',
    });
    component.onConfirmPasswordChange();

    const confirmReq = http.expectOne(`${apiUrl}/users/me/password/confirm`);
    expect(confirmReq.request.body).toEqual({
      resetToken: 'proof-token',
      newPassword: 'NewPassword123!',
      confirmPassword: 'NewPassword123!',
    });
    confirmReq.flush({
      message: 'Password updated successfully.',
      accessToken: 'fresh-jwt-token',
    });

    expect(component.passwordStep()).toBe('IDLE');
    expect(authService.getToken()).toBe('fresh-jwt-token');
  });

  it('updates In-App and External notification toggles automatically', () => {
    setup();

    component.onInAppToggle({ checked: false, originalEvent: new Event('change') });
    const inAppReq = http.expectOne(`${apiUrl}/users/me/preferences`);
    expect(inAppReq.request.body).toEqual({ inAppNotificationsEnabled: false });
    inAppReq.flush({ ...baseProfile, inAppNotificationsEnabled: false });

    component.onExternalToggle({ checked: false, originalEvent: new Event('change') });
    const extReq = http.expectOne(`${apiUrl}/users/me/preferences`);
    expect(extReq.request.body).toEqual({ externalNotificationsEnabled: false });
    extReq.flush({
      ...baseProfile,
      inAppNotificationsEnabled: false,
      externalNotificationsEnabled: false,
    });

    expect(authService.currentUser()?.inAppNotificationsEnabled).toBeFalse();
    expect(authService.currentUser()?.externalNotificationsEnabled).toBeFalse();
  });

  it('shows one section at a time and offers Clinic only to admins', () => {
    setup();
    const el = fixture.nativeElement as HTMLElement;
    const tabs = (): HTMLButtonElement[] =>
      Array.from(el.querySelectorAll<HTMLButtonElement>('.side-link'));
    const visible = (): string[] =>
      Array.from(el.querySelectorAll('.settings-panel:not([hidden]) h2')).map(
        (heading) => heading.textContent!.trim(),
      );

    expect(tabs().length).toBe(3);
    expect(visible()).toEqual(['Profile Details']);

    tabs()[1].click();
    fixture.detectChanges();
    expect(visible()).toEqual(['Mobile Number', 'Password & Security']);

    TestBed.resetTestingModule();
    setup({ ...baseProfile, role: 'admin', affiliation: 'staff' });
    expect(
      (fixture.nativeElement as HTMLElement).querySelectorAll('.side-link').length,
    ).toBe(4);
  });

  it('hides Maintenance Mode for patients and confirms before enabling for admins', () => {
    setup();
    expect(
      (fixture.nativeElement as HTMLElement).querySelector('#toggle-maintenance'),
    ).toBeNull();

    TestBed.resetTestingModule();
    setup(
      {
        ...baseProfile,
        role: 'admin',
        affiliation: 'staff',
      },
      false,
    );

    const toggleEl = (fixture.nativeElement as HTMLElement).querySelector(
      '#toggle-maintenance',
    );
    expect(toggleEl).toBeTruthy();

    const confirmSpy = spyOn(confirmService, 'confirmWarning').and.callFake(
      (opts) => opts.accept(),
    );

    component.onMaintenanceToggle({
      checked: true,
      originalEvent: new Event('change'),
    });
    expect(confirmSpy).toHaveBeenCalled();

    const maintReq = http.expectOne(`${apiUrl}/admin/settings/maintenance`);
    expect(maintReq.request.method).toBe('PATCH');
    expect(maintReq.request.body).toEqual({ maintenanceMode: true });
    maintReq.flush({ message: 'Enabled', maintenanceMode: true });

    expect(TestBed.inject(MaintenanceService).isMaintenanceMode()).toBeTrue();
  });
});
