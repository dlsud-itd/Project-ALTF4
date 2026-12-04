import { HttpErrorResponse } from '@angular/common/http';
import {
  DestroyRef,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import {
  EMPTY,
  Observable,
  Subject,
  Subscription,
  catchError,
  expand,
  map,
  of,
  reduce,
  switchMap,
  takeUntil,
} from 'rxjs';
import { PatientNotification } from '../models/notification.models';
import { getErrorMessage } from '../utils';
import { AuthService } from './auth.service';
import { NotificationsApiClient } from './notifications-api.base';

type NotificationLoadResult =
  | { notifications: PatientNotification[] }
  | { errorMessage: string };

const LOAD_ERROR_FALLBACK = 'Could not load notifications.';
const ACTION_ERROR_FALLBACK = 'Could not update notifications.';
const HTTP_UNAUTHORIZED = 401;
const RECONNECT_BASE_DELAY_MS = 2000;
const RECONNECT_MAX_DELAY_MS = 30_000;

/**
 * Shared user-isolated notification store with live SSE reconnect and session-switch cleanup.
 */
export abstract class UserNotificationsStoreBase {
  private readonly authService = inject(AuthService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly reloadRequests$ = new Subject<void>();
  private readonly cancelLoads$ = new Subject<void>();
  private hasLoaded = false;
  private streamSubscription: Subscription | null = null;
  private shouldStream = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempt = 0;
  private lastUserId: number | null = this.authService.currentUser()?.id ?? null;

  readonly notifications = signal<PatientNotification[]>([]);
  readonly isLoading = signal(false);
  readonly loadError = signal<string | null>(null);
  readonly actionError = signal<string | null>(null);
  readonly unreadCount = computed(
    (): number =>
      this.notifications().filter(
        (item: PatientNotification): boolean => !item.isRead,
      ).length,
  );

  protected constructor(
    private readonly notificationsApi: NotificationsApiClient,
    private readonly allowedRoles: readonly string[],
  ) {
    this.reloadRequests$
      .pipe(
        switchMap(() =>
          this.getAllNotifications().pipe(
            map(
              (notifications): NotificationLoadResult => ({
                notifications,
              }),
            ),
            catchError((error: unknown) =>
              of<NotificationLoadResult>({
                errorMessage:
                  error instanceof HttpErrorResponse
                    ? getErrorMessage(error, LOAD_ERROR_FALLBACK)
                    : LOAD_ERROR_FALLBACK,
              }),
            ),
            takeUntil(this.cancelLoads$),
          ),
        ),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((result) => {
        this.isLoading.set(false);
        if ('errorMessage' in result) {
          this.loadError.set(result.errorMessage);
          return;
        }

        this.hasLoaded = true;
        this.loadError.set(null);
        this.notifications.set(result.notifications);
      });

    // Clear cached notifications and close any live stream when the signed-in user changes or logs out.
    effect(() => {
      const user = this.authService.currentUser();
      const currentUserId = user?.id ?? null;
      if (currentUserId !== this.lastUserId) {
        const wasStreaming = this.shouldStream;
        this.lastUserId = currentUserId;
        this.reset();
        const role = user?.role?.toUpperCase() ?? '';
        if (wasStreaming && this.allowedRoles.includes(role)) {
          this.load(true);
          this.connectLiveUpdates();
        }
      }
    });

    this.destroyRef.onDestroy(() => this.disconnectLiveUpdates());
  }

  load(force = false): void {
    if (this.isLoading() || (this.hasLoaded && !force)) {
      return;
    }

    this.isLoading.set(true);
    this.loadError.set(null);
    this.reloadRequests$.next();
  }

  connectLiveUpdates(): void {
    this.shouldStream = true;
    const token = this.authService.getToken();
    if (!token || this.streamSubscription) {
      return;
    }

    this.clearReconnectTimer();
    this.streamSubscription = this.notificationsApi
      .streamNotifications(token)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (): void => {
          this.reconnectAttempt = 0;
          this.load(true);
        },
        error: (error: unknown): void => {
          this.streamSubscription = null;
          if (
            error instanceof HttpErrorResponse &&
            error.status === HTTP_UNAUTHORIZED
          ) {
            this.disconnectLiveUpdates();
            this.authService.clearSession();
            void this.router.navigate(['/login']);
            return;
          }
          this.scheduleReconnect();
        },
        complete: (): void => {
          this.streamSubscription = null;
          this.scheduleReconnect();
        },
      });
  }

  disconnectLiveUpdates(): void {
    this.shouldStream = false;
    this.reconnectAttempt = 0;
    this.clearReconnectTimer();
    if (this.streamSubscription) {
      this.streamSubscription.unsubscribe();
      this.streamSubscription = null;
    }
  }

  reset(): void {
    this.disconnectLiveUpdates();
    this.cancelLoads$.next();
    this.hasLoaded = false;
    this.isLoading.set(false);
    this.loadError.set(null);
    this.actionError.set(null);
    this.notifications.set([]);
  }

  markAsRead(id: number): void {
    const notification = this.notifications().find((item) => item.id === id);
    if (!notification || notification.isRead) {
      return;
    }

    this.actionError.set(null);
    this.notificationsApi
      .markAsRead(id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (updatedNotification): void => {
          this.notifications.update((items) =>
            items.map((item) =>
              item.id === id ? updatedNotification : item,
            ),
          );
        },
        error: (error: unknown): void => {
          this.actionError.set(this.getActionError(error));
        },
      });
  }

  markAsUnread(id: number): void {
    const notification = this.notifications().find((item) => item.id === id);
    if (!notification?.isRead) {
      return;
    }

    this.actionError.set(null);
    this.notificationsApi
      .markAsUnread(id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (updatedNotification): void => {
          this.notifications.update((items) =>
            items.map((item) =>
              item.id === id ? updatedNotification : item,
            ),
          );
        },
        error: (error: unknown): void => {
          this.actionError.set(this.getActionError(error));
        },
      });
  }

  markAllAsRead(): void {
    if (this.unreadCount() === 0) {
      return;
    }

    this.actionError.set(null);
    this.notificationsApi
      .markAllAsRead()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (): void => {
          const readAt = new Date().toISOString();
          this.notifications.update((items) =>
            items.map((item) =>
              item.isRead ? item : { ...item, isRead: true, readAt },
            ),
          );
        },
        error: (error: unknown): void => {
          this.actionError.set(this.getActionError(error));
        },
      });
  }

  private scheduleReconnect(): void {
    if (
      !this.shouldStream ||
      !this.authService.getToken() ||
      this.reconnectTimer
    ) {
      return;
    }

    const delayMs = Math.min(
      RECONNECT_BASE_DELAY_MS * 2 ** this.reconnectAttempt,
      RECONNECT_MAX_DELAY_MS,
    );
    this.reconnectAttempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.shouldStream && this.authService.getToken()) {
        this.load(true);
        this.connectLiveUpdates();
      }
    }, delayMs);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private getAllNotifications(): Observable<PatientNotification[]> {
    return this.notificationsApi.getMyNotifications().pipe(
      expand((response) =>
        response.page * response.limit < response.totalCount
          ? this.notificationsApi.getMyNotifications(response.page + 1)
          : EMPTY,
      ),
      reduce(
        (notifications, response) => [
          ...notifications,
          ...response.notifications,
        ],
        [] as PatientNotification[],
      ),
    );
  }

  private getActionError(error: unknown): string {
    return error instanceof HttpErrorResponse
      ? getErrorMessage(error, ACTION_ERROR_FALLBACK)
      : ACTION_ERROR_FALLBACK;
  }
}
