import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import {
  ActivatedRoute,
  convertToParamMap,
  provideRouter,
} from '@angular/router';
import { of } from 'rxjs';
import { VerificationChannel } from '@core/models';
import { AuthService } from '@core/services';
import { VerifyEmailComponent } from './verify-email.component';

describe('VerifyEmailComponent', () => {
  let component: VerifyEmailComponent;
  let fixture: ComponentFixture<VerifyEmailComponent>;
  let authService: AuthService;

  const setup = async (
    queryParams: Record<string, string> = {},
  ): Promise<void> => {
    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [VerifyEmailComponent],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideNoopAnimations(),
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: { queryParamMap: convertToParamMap(queryParams) },
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(VerifyEmailComponent);
    component = fixture.componentInstance;
    authService = TestBed.inject(AuthService);
    fixture.detectChanges();
  };

  it('hides the verification method selector until the user requests to resend', async () => {
    await setup({ email: 'juan@dlsud.edu.ph', channel: 'SMS', sent: '1' });

    expect(
      fixture.nativeElement.querySelector('app-verification-channel-selector'),
    ).toBeNull();
    expect(component.form.controls.channel.value).toBe(VerificationChannel.SMS);
    expect(component.infoMessage()).toContain('SMS');

    component.openResendOptions();
    fixture.detectChanges();

    const channelLabels = Array.from(
      fixture.nativeElement.querySelectorAll(
        'app-verification-channel-selector .p-togglebutton',
      ),
    ).map((el) => (el as HTMLElement).textContent?.trim());

    expect(channelLabels).toEqual(['Email', 'SMS']);
  });

  it('passes selected verification channel when resending and closes resend options', async () => {
    await setup({ email: 'juan@dlsud.edu.ph' });
    const resendSpy = spyOn(authService, 'resendVerification').and.returnValue(
      of({ message: 'Code sent.', cooldownSeconds: 60 }),
    );

    component.openResendOptions();
    component.form.controls.channel.setValue(VerificationChannel.SMS);
    component.onResend();

    expect(resendSpy).toHaveBeenCalledWith({
      email: 'juan@dlsud.edu.ph',
      channel: VerificationChannel.SMS,
    });
    expect(component.showResendOptions()).toBeFalse();
  });
});
