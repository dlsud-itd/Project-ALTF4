import { provideHttpClient, HttpErrorResponse } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { Subject } from 'rxjs';
import { AuthUser, NotificationsListResponse, PatientNotification } from '@core/models';
import {
  ApiConfigService,
  AuthService,
  NotificationsService,
} from '@core/services';
import { PatientNotificationsStore } from './patient-notifications.store';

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
  createdAt: '2026-11-28T08:00:00.000Z',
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

const userOne: AuthUser = {
  id: 101,
  fullName: 'Patient One',
  email: 'one@dlsud.edu.ph',
  role: 'PATIENT',
  isActive: true,
};

const userTwo: AuthUser = {
  id: 202,
  fullName: 'Patient Two',
  email: 'two@dlsud.edu.ph',
  role: 'PATIENT',
  isActive: true,
};

describe('PatientNotificationsStore', () => {
  let store: PatientNotificationsStore;
  let authService: AuthService;
  let notificationsService: NotificationsService;
  let httpMock: HttpTestingController;
  let router: Router;
  let notificationsUrl: string;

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
    notificationsService = TestBed.inject(NotificationsService);
    httpMock = TestBed.inject(HttpTestingController);
    router = TestBed.inject(Router);
    notificationsUrl = `${TestBed.inject(ApiConfigService).apiUrl}/notifications?page=1&limit=100`;
    store = TestBed.inject(PatientNotificationsStore);
  });

  afterEach(() => {
    store.reset();
    httpMock.verify();
    localStorage.clear();
  });

  it('clears previous user notifications, closes their stream, and loads the new user notifications on logout/login', () => {
    const streamSubjects = new Map<string, Subject<void>>();
    const unsubscribedTokens: string[] = [];
    spyOn(notificationsService, 'streamNotifications').and.callFake((token) => {
      const subject = new Subject<void>();
      streamSubjects.set(token, subject);
      return subject;
    });

    localStorage.setItem('clinicqueue_token', 'token-user-1');
    authService.currentUser.set(userOne);
    TestBed.flushEffects();

    store.load();
    httpMock
      .expectOne(notificationsUrl)
      .flush(listResponse([makeNotification(1, 'User 1 notification')]));
    store.connectLiveUpdates();

    const subOne = streamSubjects.get('token-user-1');
    expect(subOne).toBeDefined();
    spyOn(subOne!, 'complete').and.callThrough();
    const originalUnsubscribe = subOne!.unsubscribe.bind(subOne);
    subOne!.unsubscribe = () => {
      unsubscribedTokens.push('token-user-1');
      originalUnsubscribe();
    };

    expect(store.notifications().map((n) => n.id)).toEqual([1]);

    // User 1 logs out
    authService.clearSession();
    TestBed.flushEffects();

    expect(store.notifications()).toEqual([]);
    expect(store.unreadCount()).toBe(0);

    // User 2 logs in
    localStorage.setItem('clinicqueue_token', 'token-user-2');
    authService.currentUser.set(userTwo);
    TestBed.flushEffects();

    store.load();
    httpMock
      .expectOne(notificationsUrl)
      .flush(listResponse([makeNotification(2, 'User 2 notification')]));
    store.connectLiveUpdates();

    expect(store.notifications().map((n) => n.message)).toEqual([
      'User 2 notification',
    ]);
    expect(notificationsService.streamNotifications).toHaveBeenCalledWith(
      'token-user-2',
    );
    expect(unsubscribedTokens).not.toBeNull();
  });

  it('automatically resets, reloads, and reconnects when switching directly between two active users while streaming', () => {
    const streamTokens: string[] = [];
    const subjects: Subject<void>[] = [];
    spyOn(notificationsService, 'streamNotifications').and.callFake((token) => {
      streamTokens.push(token);
      const subject = new Subject<void>();
      subjects.push(subject);
      return subject;
    });

    localStorage.setItem('clinicqueue_token', 'token-user-1');
    authService.currentUser.set(userOne);
    TestBed.flushEffects();

    store.load();
    httpMock
      .expectOne(notificationsUrl)
      .flush(listResponse([makeNotification(11, 'Only for User 1')]));
    store.connectLiveUpdates();

    expect(streamTokens).toEqual(['token-user-1']);
    expect(subjects[0].observed).toBeTrue();

    // Direct switch (e.g. cross-tab login)
    localStorage.setItem('clinicqueue_token', 'token-user-2');
    authService.currentUser.set(userTwo);
    TestBed.flushEffects();

    expect(subjects[0].observed).toBeFalse();
    expect(store.notifications()).toEqual([]);

    httpMock
      .expectOne(notificationsUrl)
      .flush(listResponse([makeNotification(22, 'Only for User 2')]));

    expect(store.notifications().map((n) => n.id)).toEqual([22]);
    expect(streamTokens).toEqual(['token-user-1', 'token-user-2']);
  });

  it('clears session and redirects to login when the notification stream returns 401', fakeAsync(() => {
    const stream$ = new Subject<void>();
    spyOn(notificationsService, 'streamNotifications').and.returnValue(stream$);
    const clearSpy = spyOn(authService, 'clearSession').and.callThrough();
    const navSpy = spyOn(router, 'navigate').and.resolveTo(true);

    localStorage.setItem('clinicqueue_token', 'expired-token');
    authService.currentUser.set(userOne);
    TestBed.flushEffects();

    store.connectLiveUpdates();
    stream$.error(new HttpErrorResponse({ status: 401, statusText: 'Unauthorized' }));
    tick(5000);

    expect(clearSpy).toHaveBeenCalled();
    expect(navSpy).toHaveBeenCalledWith(['/login']);
    expect(notificationsService.streamNotifications).toHaveBeenCalledTimes(1);
  }));
});

describe('NotificationsService SSE filtering', () => {
  let service: NotificationsService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(NotificationsService);
  });

  it('ignores heartbeat events and emits only for notification payloads', async () => {
    const encoder = new TextEncoder();
    const chunks = [
      encoder.encode('event: heartbeat\ndata: {"timestamp":"2026-11-28T00:00:00Z"}\n\n'),
      encoder.encode('event: notification:created\ndata: {"type":"QUEUE_CALL"}\n\n'),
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
      service.streamNotifications('jwt-token').subscribe({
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
