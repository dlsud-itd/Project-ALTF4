import { provideHttpClient, HttpErrorResponse } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { Subject } from 'rxjs';
import {
  AuthUser,
  NotificationsListResponse,
  PatientNotification,
} from '@core/models';
import {
  ApiConfigService,
  AuthService,
  StaffNotificationsService,
} from '@core/services';
import { StaffNotificationsStore } from './staff-notifications.store';

const makeNotification = (
  id: number,
  message: string,
): PatientNotification => ({
  id,
  type: 'BOOKING_CONFIRMATION',
  title: 'Booking confirmed',
  message,
  appointmentId: id,
  queueEntryId: null,
  isRead: false,
  readAt: null,
  createdAt: '2026-12-02T08:00:00.000Z',
});

const listResponse = (
  notifications: PatientNotification[],
): NotificationsListResponse => ({
  notifications,
  unreadCount: notifications.filter((item) => !item.isRead).length,
  totalCount: notifications.length,
  page: 1,
  limit: 100,
});

const staffOne: AuthUser = {
  id: 301,
  fullName: 'Nurse One',
  email: 'staff1@dlsud.edu.ph',
  role: 'STAFF',
  isActive: true,
};

const staffTwo: AuthUser = {
  id: 302,
  fullName: 'Nurse Two',
  email: 'staff2@dlsud.edu.ph',
  role: 'STAFF',
  isActive: true,
};

describe('StaffNotificationsStore', () => {
  let store: StaffNotificationsStore;
  let authService: AuthService;
  let staffNotificationsService: StaffNotificationsService;
  let httpMock: HttpTestingController;
  let router: Router;
  let staffNotificationsUrl: string;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    });

    authService = TestBed.inject(AuthService);
    staffNotificationsService = TestBed.inject(StaffNotificationsService);
    httpMock = TestBed.inject(HttpTestingController);
    router = TestBed.inject(Router);
    staffNotificationsUrl = `${TestBed.inject(ApiConfigService).apiUrl}/staff/notifications?page=1&limit=100`;
    store = TestBed.inject(StaffNotificationsStore);
  });

  afterEach(() => {
    store.reset();
    httpMock.verify();
    localStorage.clear();
  });

  it('clears previous staff notifications on logout and loads new staff notifications on login', () => {
    const streamSubjects = new Map<string, Subject<void>>();
    spyOn(staffNotificationsService, 'streamNotifications').and.callFake(
      (token) => {
        const subject = new Subject<void>();
        streamSubjects.set(token, subject);
        return subject;
      },
    );

    localStorage.setItem('clinicqueue_token', 'token-staff-1');
    authService.currentUser.set(staffOne);
    TestBed.flushEffects();

    store.load();
    httpMock
      .expectOne(staffNotificationsUrl)
      .flush(listResponse([makeNotification(1, 'Staff 1 notification')]));
    store.connectLiveUpdates();

    expect(store.notifications().map((n) => n.id)).toEqual([1]);
    expect(streamSubjects.get('token-staff-1')?.observed).toBeTrue();

    // Staff 1 logs out
    authService.clearSession();
    TestBed.flushEffects();

    expect(store.notifications()).toEqual([]);
    expect(store.unreadCount()).toBe(0);
    expect(streamSubjects.get('token-staff-1')?.observed).toBeFalse();

    // Staff 2 logs in
    localStorage.setItem('clinicqueue_token', 'token-staff-2');
    authService.currentUser.set(staffTwo);
    TestBed.flushEffects();

    store.load();
    httpMock
      .expectOne(staffNotificationsUrl)
      .flush(listResponse([makeNotification(2, 'Staff 2 notification')]));
    store.connectLiveUpdates();

    expect(store.notifications().map((n) => n.message)).toEqual([
      'Staff 2 notification',
    ]);
    expect(staffNotificationsService.streamNotifications).toHaveBeenCalledWith(
      'token-staff-2',
    );
  });

  it('resets, reloads, and reconnects when switching directly between two staff accounts', () => {
    const streamTokens: string[] = [];
    const subjects: Subject<void>[] = [];
    spyOn(staffNotificationsService, 'streamNotifications').and.callFake(
      (token) => {
        streamTokens.push(token);
        const subject = new Subject<void>();
        subjects.push(subject);
        return subject;
      },
    );

    localStorage.setItem('clinicqueue_token', 'token-staff-1');
    authService.currentUser.set(staffOne);
    TestBed.flushEffects();

    store.load();
    httpMock
      .expectOne(staffNotificationsUrl)
      .flush(listResponse([makeNotification(11, 'Only for Staff 1')]));
    store.connectLiveUpdates();

    expect(streamTokens).toEqual(['token-staff-1']);
    expect(subjects[0].observed).toBeTrue();

    localStorage.setItem('clinicqueue_token', 'token-staff-2');
    authService.currentUser.set(staffTwo);
    TestBed.flushEffects();

    expect(subjects[0].observed).toBeFalse();
    expect(store.notifications()).toEqual([]);

    httpMock
      .expectOne(staffNotificationsUrl)
      .flush(listResponse([makeNotification(22, 'Only for Staff 2')]));

    expect(store.notifications().map((n) => n.id)).toEqual([22]);
    expect(streamTokens).toEqual(['token-staff-1', 'token-staff-2']);
  });

  it('clears session and redirects to login when the staff stream returns 401', fakeAsync(() => {
    const stream$ = new Subject<void>();
    spyOn(staffNotificationsService, 'streamNotifications').and.returnValue(
      stream$,
    );
    const clearSpy = spyOn(authService, 'clearSession').and.callThrough();
    const navSpy = spyOn(router, 'navigate').and.resolveTo(true);

    localStorage.setItem('clinicqueue_token', 'expired-staff-token');
    authService.currentUser.set(staffOne);
    TestBed.flushEffects();

    store.connectLiveUpdates();
    stream$.error(
      new HttpErrorResponse({ status: 401, statusText: 'Unauthorized' }),
    );
    tick(5000);

    expect(clearSpy).toHaveBeenCalled();
    expect(navSpy).toHaveBeenCalledWith(['/login']);
    expect(staffNotificationsService.streamNotifications).toHaveBeenCalledTimes(
      1,
    );
  }));
});

describe('StaffNotificationsService SSE filtering', () => {
  let service: StaffNotificationsService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(StaffNotificationsService);
  });

  it('ignores heartbeat events and emits only for notification payloads', async () => {
    const encoder = new TextEncoder();
    const chunks = [
      encoder.encode(
        'event: heartbeat\ndata: {"timestamp":"2026-12-02T00:00:00Z"}\n\n',
      ),
      encoder.encode(
        'event: notification:created\ndata: {"type":"BOOKING_CONFIRMATION"}\n\n',
      ),
    ];
    let index = 0;

    const fakeResponse = {
      ok: true,
      status: 200,
      statusText: 'OK',
      body: {
        getReader: () => ({
          read: async () => {
            if (index < chunks.length) {
              return { done: false, value: chunks[index++] };
            }
            return { done: true, value: undefined };
          },
        }),
      },
    } as unknown as Response;

    spyOn(window, 'fetch').and.resolveTo(fakeResponse);

    let emissionCount = 0;
    await new Promise<void>((resolve, reject) => {
      service.streamNotifications('staff-jwt-token').subscribe({
        next: () => {
          emissionCount += 1;
        },
        error: reject,
        complete: resolve,
      });
    });

    expect(emissionCount).toBe(1);
  });
});
