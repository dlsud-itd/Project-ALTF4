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
}
