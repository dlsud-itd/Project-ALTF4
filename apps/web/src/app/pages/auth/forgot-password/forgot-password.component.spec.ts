import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { VerificationChannel } from '@core/models';
import { AuthService } from '@core/services';
import {
  ForgotPasswordComponent,
  ForgotPasswordStep,
} from './forgot-password.component';

describe('ForgotPasswordComponent', () => {
  let component: ForgotPasswordComponent;
  let fixture: ComponentFixture<ForgotPasswordComponent>;
  let authService: AuthService;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ForgotPasswordComponent],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideNoopAnimations(),
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ForgotPasswordComponent);
    component = fixture.componentInstance;
    authService = TestBed.inject(AuthService);
    fixture.detectChanges();
  });

  it('renders Email and SMS delivery options', () => {
    const channelLabels = Array.from(
      fixture.nativeElement.querySelectorAll(
        'app-verification-channel-selector .p-togglebutton',
      ),
    ).map((el) => (el as HTMLElement).textContent?.trim());

    expect(channelLabels).toEqual(['Email', 'SMS']);
  });

  it('requests reset OTP with chosen SMS channel and advances to verify step', () => {
    const requestSpy = spyOn(authService, 'requestPasswordReset').and.returnValue(
      of({ message: 'SMS verification code sent.', cooldownSeconds: 60 }),
    );

    component.requestForm.setValue({
      email: 'Juan@dlsud.edu.ph',
      channel: VerificationChannel.SMS,
    });
    component.onRequestSubmit();
    fixture.detectChanges();

    expect(requestSpy).toHaveBeenCalledWith({
      email: 'juan@dlsud.edu.ph',
      channel: VerificationChannel.SMS,
    });
    expect(component.step()).toBe(ForgotPasswordStep.VERIFY);
    expect(
      (fixture.nativeElement as HTMLElement).querySelector('.auth-subtitle')
        ?.textContent,
    ).toContain('SMS');
  });
});
