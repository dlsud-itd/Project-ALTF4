import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { NgZone } from '@angular/core';
import { Observable } from 'rxjs';
import {
  MarkAllNotificationsReadResponse,
  NotificationsListResponse,
  PatientNotification,
} from '../models';
import { ApiConfigService } from './api-config.service';

const NOTIFICATIONS_PAGE_SIZE = 100;
const HEARTBEAT_EVENT_PATTERN = /^event:\s*heartbeat\b/m;
const DATA_LINE_PATTERN = /^data:/m;

export interface NotificationsApiClient {
  getMyNotifications(page?: number): Observable<NotificationsListResponse>;
  markAsRead(id: number): Observable<PatientNotification>;
  markAsUnread(id: number): Observable<PatientNotification>;
  markAllAsRead(): Observable<MarkAllNotificationsReadResponse>;
  streamNotifications(token: string): Observable<void>;
}

/**
 * Shared HTTP and SSE client for user-scoped notification endpoints.
 */
export abstract class BaseNotificationsApiService
  implements NotificationsApiClient
{
  protected constructor(
    private readonly http: HttpClient,
    private readonly apiConfig: ApiConfigService,
    private readonly zone: NgZone,
    private readonly resourcePath: string,
  ) {}

  getMyNotifications(page = 1): Observable<NotificationsListResponse> {
    const params = new HttpParams()
      .set('page', page)
      .set('limit', NOTIFICATIONS_PAGE_SIZE);
    return this.http.get<NotificationsListResponse>(
      `${this.apiConfig.apiUrl}/${this.resourcePath}`,
      { params },
    );
  }

  markAsRead(id: number): Observable<PatientNotification> {
    return this.http.patch<PatientNotification>(
      `${this.apiConfig.apiUrl}/${this.resourcePath}/${id}/read`,
      {},
    );
  }

  markAsUnread(id: number): Observable<PatientNotification> {
    return this.http.patch<PatientNotification>(
      `${this.apiConfig.apiUrl}/${this.resourcePath}/${id}/unread`,
      {},
    );
  }

  markAllAsRead(): Observable<MarkAllNotificationsReadResponse> {
    return this.http.patch<MarkAllNotificationsReadResponse>(
      `${this.apiConfig.apiUrl}/${this.resourcePath}/read-all`,
      {},
    );
  }

  streamNotifications(token: string): Observable<void> {
    return new Observable<void>((observer) => {
      if (typeof window === 'undefined' || typeof fetch === 'undefined') {
        observer.complete();
        return;
      }

      const controller = new AbortController();
      const streamUrl = `${this.apiConfig.apiUrl}/${this.resourcePath}/stream`;

      const connect = async (): Promise<void> => {
        try {
          const response = await fetch(streamUrl, {
            method: 'GET',
            cache: 'no-store',
            headers: {
              Authorization: `Bearer ${token}`,
              Accept: 'text/event-stream',
            },
            signal: controller.signal,
          });

          if (!response.ok || !response.body) {
            this.zone.run(() =>
              observer.error(
                new HttpErrorResponse({
                  status: response.status,
                  statusText: response.statusText,
                  url: streamUrl,
                }),
              ),
            );
            return;
          }

          const reader = response.body.getReader();
          const decoder = new TextDecoder();
          let buffer = '';

          while (!controller.signal.aborted) {
            const { done, value } = await reader.read();
            if (done) {
              break;
            }
            buffer += decoder.decode(value, { stream: true });
            const blocks = buffer.split(/\r?\n\r?\n/);
            buffer = blocks.pop() ?? '';

            for (const block of blocks) {
              if (
                DATA_LINE_PATTERN.test(block) &&
                !HEARTBEAT_EVENT_PATTERN.test(block)
              ) {
                this.zone.run(() => observer.next());
              }
            }
          }
          if (!controller.signal.aborted) {
            this.zone.run(() => observer.complete());
          }
        } catch (error: unknown) {
          if (!controller.signal.aborted) {
            this.zone.run(() => observer.error(error));
          }
        }
      };

      void connect();

      return () => {
        controller.abort();
      };
    });
  }
}
