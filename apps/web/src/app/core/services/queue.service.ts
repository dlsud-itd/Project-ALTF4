import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { ApiConfigService } from './api-config.service';
import { AuthService } from './auth.service';
import {
  QueueStatusResponse,
  DailyQueueSession,
  WalkInRequest,
  WalkInResponse,
  CallNextRequest,
  CallNextResponse,
  RecallCurrentResponse,
  UpdateEntryStatusRequest,
  UpdateEntryStatusResponse,
  TrackingStatusResponse,
  PatientQueueEntryResponse,
  WalkInQrResponse,
  SelfWalkInInfoResponse,
} from '../models/queue.models';

@Injectable({
  providedIn: 'root',
})
export class QueueService {
  constructor(
    private readonly http: HttpClient,
    private readonly apiConfig: ApiConfigService,
    private readonly authService: AuthService,
  ) {}

  getTodayQueue(): Observable<DailyQueueSession> {
    return this.http.get<DailyQueueSession>(`${this.apiConfig.apiUrl}/queues/today`);
  }

  getQueueStatus(queueId: number): Observable<QueueStatusResponse> {
    return this.http.get<QueueStatusResponse>(`${this.apiConfig.apiUrl}/queues/${queueId}/status`);
  }

  getStaffQueueStatus(queueId: number): Observable<QueueStatusResponse> {
    return this.http.get<QueueStatusResponse>(
      `${this.apiConfig.apiUrl}/queues/${queueId}/staff-status`,
      { headers: this.authService.getAuthHeaders() },
    );
  }

  joinWalkIn(queueId: number, req: WalkInRequest): Observable<WalkInResponse> {
    return this.http.post<WalkInResponse>(`${this.apiConfig.apiUrl}/queues/${queueId}/walk-in`, req);
  }

  joinOnline(queueId: number, req: WalkInRequest): Observable<WalkInResponse> {
    return this.http.post<WalkInResponse>(
      `${this.apiConfig.apiUrl}/queues/${queueId}/online`,
      req,
      { headers: this.authService.getAuthHeaders() },
    );
  }

  trackByToken(token: string): Observable<TrackingStatusResponse> {
    return this.http.get<TrackingStatusResponse>(
      `${this.apiConfig.apiUrl}/queues/track/${encodeURIComponent(token)}`,
    );
  }

  getMyQueueEntry(queueId: number): Observable<PatientQueueEntryResponse | null> {
    return this.http.get<PatientQueueEntryResponse | null>(
      `${this.apiConfig.apiUrl}/queues/${queueId}/my-entry`,
      { headers: this.authService.getAuthHeaders() },
    );
  }

  generateStaffQueueNumber(queueId: number, req: WalkInRequest): Observable<WalkInResponse> {
    return this.http.post<WalkInResponse>(
      `${this.apiConfig.apiUrl}/queues/${queueId}/staff-generated`,
      req,
      { headers: this.authService.getAuthHeaders() },
    );
  }

  getWalkInQr(): Observable<WalkInQrResponse> {
    return this.http.get<WalkInQrResponse>(`${this.apiConfig.apiUrl}/queues/walk-in-qr`, {
      headers: this.authService.getAuthHeaders(),
    });
  }

  getSelfWalkInInfo(code: string): Observable<SelfWalkInInfoResponse> {
    return this.http.get<SelfWalkInInfoResponse>(
      `${this.apiConfig.apiUrl}/queues/self-walk-in/${encodeURIComponent(code)}`,
    );
  }

  joinSelfWalkIn(code: string, req: WalkInRequest): Observable<WalkInResponse> {
    return this.http.post<WalkInResponse>(
      `${this.apiConfig.apiUrl}/queues/self-walk-in/${encodeURIComponent(code)}`,
      req,
    );
  }

  callNext(queueId: number, req: CallNextRequest): Observable<CallNextResponse> {
    return this.http.post<CallNextResponse>(
      `${this.apiConfig.apiUrl}/queues/${queueId}/call-next`,
      req,
      { headers: this.authService.getAuthHeaders() },
    );
  }

  recallCurrent(queueId: number): Observable<RecallCurrentResponse> {
    return this.http.post<RecallCurrentResponse>(
      `${this.apiConfig.apiUrl}/queues/${queueId}/recall-current`,
      {},
      { headers: this.authService.getAuthHeaders() },
    );
  }

  updateEntryStatus(
    queueId: number,
    entryId: number,
    req: UpdateEntryStatusRequest,
  ): Observable<UpdateEntryStatusResponse> {
    return this.http.patch<UpdateEntryStatusResponse>(
      `${this.apiConfig.apiUrl}/queues/${queueId}/entries/${entryId}`,
      req,
      { headers: this.authService.getAuthHeaders() },
    );
  }

  reopenQueue(queueId: number): Observable<{ message: string; is_open: boolean }> {
    return this.http.post<{ message: string; is_open: boolean }>(
      `${this.apiConfig.apiUrl}/queues/${queueId}/reopen`,
      {},
      { headers: this.authService.getAuthHeaders() },
    );
  }

  moveEntry(
    queueId: number,
    entryId: number,
    direction: 'UP' | 'DOWN',
  ): Observable<{ message: string }> {
    return this.http.post<{ message: string }>(
      `${this.apiConfig.apiUrl}/queues/${queueId}/entries/${entryId}/move`,
      { direction },
      { headers: this.authService.getAuthHeaders() },
    );
  }

  closeQueue(queueId: number): Observable<{
    message: string;
    is_open: boolean;
    moved_to_needs_reschedule: number;
  }> {
    return this.http.post<{
      message: string;
      is_open: boolean;
      moved_to_needs_reschedule: number;
    }>(
      `${this.apiConfig.apiUrl}/queues/${queueId}/close`,
      {},
      { headers: this.authService.getAuthHeaders() },
    );
  }

  callMissedNow(
    queueId: number,
    appointmentId: number,
    req: CallNextRequest,
  ): Observable<unknown> {
    return this.http.post(
      `${this.apiConfig.apiUrl}/queues/${queueId}/missed/${appointmentId}/call-now`,
      req,
      { headers: this.authService.getAuthHeaders() },
    );
  }

  carryOverMissed(
    queueId: number,
    appointmentId: number,
  ): Observable<{ carriedOver: boolean; newSlotId?: number }> {
    return this.http.post<{ carriedOver: boolean; newSlotId?: number }>(
      `${this.apiConfig.apiUrl}/queues/${queueId}/missed/${appointmentId}/carry-over`,
      {},
      { headers: this.authService.getAuthHeaders() },
    );
  }

  sendRescheduleOffer(
    queueId: number,
    appointmentId: number,
  ): Observable<{ moved: boolean }> {
    return this.http.post<{ moved: boolean }>(
      `${this.apiConfig.apiUrl}/queues/${queueId}/missed/${appointmentId}/needs-reschedule`,
      {},
      { headers: this.authService.getAuthHeaders() },
    );
  }
}
