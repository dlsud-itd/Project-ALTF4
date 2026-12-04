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
  AdminNotificationsService,
  ApiConfigService,
  AuthService,
} from '@core/services';
import { AdminNotificationsStore } from './admin-notifications.store';

const makeNotification = (
  id: number,
  message: string,
): PatientNotification => ({
  id,
  type: 'ADMIN_ACCOUNT_EVENT',
  title: 'Account activity',
  message,
  appointmentId: null,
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

const adminOne: AuthUser = {
  id: 401,
  fullName: 'Admin One',
  email: 'admin1@dlsud.edu.ph',
  role: 'ADMIN',
  isActive: true,
};

const adminTwo: AuthUser = {
  id: 402,
  fullName: 'Admin Two',
  email: 'admin2@dlsud.edu.ph',
  role: 'ADMIN',
  isActive: true,
};

describe('AdminNotificationsStore', () => {
  let store: AdminNotificationsStore;
  let authService: AuthService;
  let adminNotificationsService: AdminNotificationsService;
  let httpMock: HttpTestingController;
  let router: Router;
  let adminNotificationsUrl: string;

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
    adminNotificationsService = TestBed.inject(AdminNotificationsService);
    httpMock = TestBed.inject(HttpTestingController);
    router = TestBed.inject(Router);
    adminNotificationsUrl = `${TestBed.inject(ApiConfigService).apiUrl}/admin/notifications?page=1&limit=100`;
    store = TestBed.inject(AdminNotificationsStore);
  });

  afterEach(() => {
    store.reset();
    httpMock.verify();
    localStorage.clear();
  });

  it('isolates notifications per admin account on logout and login', () => {
    const streamSubjects = new Map<string, Subject<void>>();
    spyOn(adminNotificationsService, 'streamNotifications').and.callFake(
      (token) => {
        const subject = new Subject<void>();
        streamSubjects.set(token, subject);
        return subject;
      },
    );

    localStorage.setItem('clinicqueue_token', 'token-admin-1');
    authService.currentUser.set(adminOne);
    TestBed.flushEffects();

    store.load();
    httpMock
      .expectOne(adminNotificationsUrl)
      .flush(listResponse([makeNotification(1, 'Admin 1 alert')]));
    store.connectLiveUpdates();

    expect(store.notifications().map((n) => n.id)).toEqual([1]);

    authService.clearSession();
    TestBed.flushEffects();
    expect(store.notifications()).toEqual([]);

    localStorage.setItem('clinicqueue_token', 'token-admin-2');
    authService.currentUser.set(adminTwo);
    TestBed.flushEffects();

    store.load();
    httpMock
      .expectOne(adminNotificationsUrl)
      .flush(listResponse([makeNotification(2, 'Admin 2 alert')]));
    expect(store.notifications().map((n) => n.message)).toEqual([
      'Admin 2 alert',
    ]);
  });

  it('clears session and redirects to login when admin stream returns 401', fakeAsync(() => {
    const stream$ = new Subject<void>();
    spyOn(adminNotificationsService, 'streamNotifications').and.returnValue(
      stream$,
    );
    const clearSpy = spyOn(authService, 'clearSession').and.callThrough();
    const navSpy = spyOn(router, 'navigate').and.resolveTo(true);

    localStorage.setItem('clinicqueue_token', 'expired-admin-token');
    authService.currentUser.set(adminOne);
    TestBed.flushEffects();

    store.connectLiveUpdates();
    stream$.error(
      new HttpErrorResponse({ status: 401, statusText: 'Unauthorized' }),
    );
    tick(5000);

    expect(clearSpy).toHaveBeenCalled();
    expect(navSpy).toHaveBeenCalledWith(['/login']);
  }));
});
