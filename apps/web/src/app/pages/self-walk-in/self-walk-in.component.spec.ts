import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { of, Subject, throwError } from 'rxjs';
import { QueueService, SseService } from '@core/services';
import { QueueStatus } from '@core/models';
import {
  SELF_WALK_IN_STORAGE_KEY,
  SelfWalkInComponent,
} from './self-walk-in.component';

describe('SelfWalkInComponent', () => {
  let fixture: ComponentFixture<SelfWalkInComponent>;
  let queueService: jasmine.SpyObj<QueueService>;
  let sse: jasmine.SpyObj<SseService>;

  beforeEach(() => {
    localStorage.removeItem(SELF_WALK_IN_STORAGE_KEY);
    queueService = jasmine.createSpyObj('QueueService', [
      'getSelfWalkInInfo',
      'joinSelfWalkIn',
      'trackByToken',
    ]);
    queueService.getSelfWalkInInfo.and.returnValue(
      of({ clinic_date: '2026-11-06', closed_reason: null }),
    );
    queueService.joinSelfWalkIn.and.returnValue(
      of({
        queue_entry_id: 9,
        queue_id: 1,
        ticket_number: 'W-007',
        position_in_queue: 3,
        estimated_wait_minutes: null,
        status: QueueStatus.WAITING,
        tracking_token: 'trk_abc',
        joined_at: '2026-11-06T02:00:00.000Z',
      }),
    );
    queueService.trackByToken.and.returnValue(
      of({
        ticket_number: 'W-007',
        status: QueueStatus.CALLED,
        position_in_queue: 0,
        estimated_wait_minutes: null,
      }),
    );
    sse = jasmine.createSpyObj('SseService', ['subscribeToQueue', 'disconnect'], {
      connected$: of(true),
      queueUpdated$: new Subject(),
      queueCalled$: new Subject(),
      reconnected$: new Subject(),
    });
    TestBed.configureTestingModule({
      imports: [SelfWalkInComponent],
      providers: [
        provideNoopAnimations(),
        { provide: QueueService, useValue: queueService },
        { provide: SseService, useValue: sse },
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { paramMap: convertToParamMap({ code: 'abc' }) } },
        },
      ],
    });
  });

  afterEach(() => localStorage.removeItem(SELF_WALK_IN_STORAGE_KEY));

  const render = (): HTMLElement => {
    fixture = TestBed.createComponent(SelfWalkInComponent);
    fixture.detectChanges();
    return fixture.nativeElement;
  };

  it('sends the form with the scanned code and shows the ticket', () => {
    const element = render();
    fixture.componentInstance.form.setValue({
      name: ' Jane   Doe ',
      phoneNumber: '+639171234567',
      email: '',
      reasonForVisit: ' Headache ',
    });
    fixture.componentInstance.submit();
    fixture.detectChanges();

    expect(queueService.joinSelfWalkIn).toHaveBeenCalledWith('abc', {
      name: 'Jane Doe',
      phoneNumber: '+639171234567',
      reasonForVisit: 'Headache',
    });
    expect(element.querySelector('.ticket-number')?.textContent).toContain('W-007');
    expect(sse.subscribeToQueue).toHaveBeenCalledWith(1);
    expect(element.querySelectorAll('.tracker-step.current').length).toBe(1);
  });

  it('does not send an empty form', () => {
    render();
    fixture.componentInstance.submit();

    expect(queueService.joinSelfWalkIn).not.toHaveBeenCalled();
  });

  it('shows the live ticket again after a reload', () => {
    localStorage.setItem(
      SELF_WALK_IN_STORAGE_KEY,
      JSON.stringify({ code: 'abc', token: 'trk_abc', ticketNumber: 'W-007' }),
    );
    const element = render();

    expect(queueService.trackByToken).toHaveBeenCalledWith('trk_abc');
    expect(element.textContent).toContain("It's your turn");
    expect(element.querySelector('form')).toBeNull();
  });

  it('opens the ticket from the texted link', () => {
    TestBed.overrideProvider(ActivatedRoute, {
      useValue: { snapshot: { paramMap: convertToParamMap({ token: 'trk_abc' }) } },
    });
    const element = render();

    expect(queueService.trackByToken).toHaveBeenCalledWith('trk_abc');
    expect(queueService.getSelfWalkInInfo).not.toHaveBeenCalled();
    expect(element.querySelector('.ticket-number')?.textContent).toContain('W-007');
  });

  it('hides the form for an expired code', () => {
    queueService.getSelfWalkInInfo.and.returnValue(
      throwError(
        () =>
          new HttpErrorResponse({
            status: 404,
            error: { message: 'This QR code is no longer valid.' },
          }),
      ),
    );
    const element = render();

    expect(element.textContent).toContain('no longer valid');
    expect(element.querySelector('form')).toBeNull();
  });

  it('hides the form while the clinic is closed', () => {
    queueService.getSelfWalkInInfo.and.returnValue(
      of({ clinic_date: '2026-11-06', closed_reason: 'Clinic opens at 8:00 AM.' }),
    );
    const element = render();

    expect(element.textContent).toContain('Clinic opens at 8:00 AM.');
    expect(element.querySelector('form')).toBeNull();
  });
});
