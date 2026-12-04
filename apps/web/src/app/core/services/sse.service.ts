import { Injectable, NgZone, OnDestroy } from '@angular/core';
import { BehaviorSubject, Observable, Subject } from 'rxjs';
import { ApiConfigService } from './api-config.service';

// Real-time payload dispatched when a patient ticket is called to a station.
export type QueueCalledEvent = {
  queueId: number;
  queueEntryId: number;
  ticketNumber: string;
  roomNumber: string;
  calledAt: string;
};

// Real-time payload dispatched when queue status or total waiting counts change.
export type QueueUpdatedEvent = {
  queueId: number;
  queueEntryId?: number;
  ticketNumber?: string;
  status: string;
  totalWaiting: number;
  timestamp: string;
};

// Tracks the active lifecycle states of the Server-Sent Events stream.
export enum SseConnectionStatus {
  DISCONNECTED = 'DISCONNECTED',
  CONNECTING = 'CONNECTING',
  CONNECTED = 'CONNECTED',
}

// Service managing Server-Sent Events connections to stream live queue updates to Angular components.
@Injectable({
  providedIn: 'root',
})
export class SseService implements OnDestroy {
  private eventSource: EventSource | null = null;
  private currentQueueId: number | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempts = 0;
  private hasConnectedOnce = false;
  private readonly isConnected$ = new BehaviorSubject<boolean>(false);
  private readonly queueCalledSubject$ = new Subject<QueueCalledEvent>();
  private readonly queueUpdatedSubject$ = new Subject<QueueUpdatedEvent>();
  private readonly reconnectedSubject$ = new Subject<void>();

  constructor(
    private readonly apiConfig: ApiConfigService,
    private readonly zone: NgZone,
  ) {}

  // Observable emitting the current connection status of the EventSource stream.
  get connected$(): Observable<boolean> {
    return this.isConnected$.asObservable();
  }

  // Observable streaming incoming patient call events for the subscribed queue.
  get queueCalled$(): Observable<QueueCalledEvent> {
    return this.queueCalledSubject$.asObservable();
  }

  // Observable streaming queue status changes and waiting count updates.
  get queueUpdated$(): Observable<QueueUpdatedEvent> {
    return this.queueUpdatedSubject$.asObservable();
  }

  get reconnected$(): Observable<void> {
    return this.reconnectedSubject$.asObservable();
  }

  get isConnected(): boolean {
    return this.isConnected$.value;
  }

  // Establishes an EventSource stream for the given queue ID and listens for server events.
  subscribeToQueue(queueId: number): void {
    if (typeof window === 'undefined') {
      return;
    }

    if (this.currentQueueId === queueId && this.eventSource) {
      return;
    }

    this.disconnect();
    this.currentQueueId = queueId;
    this.hasConnectedOnce = false;
    this.reconnectAttempts = 0;
    this.connect(queueId);
  }

  private connect(queueId: number): void {
    if (typeof window === 'undefined' || this.currentQueueId !== queueId) {
      return;
    }

    const sseUrl = `${this.apiConfig.apiUrl}/queues/${queueId}/events`;
    this.eventSource = new EventSource(sseUrl, { withCredentials: true });

    this.eventSource.onopen = (): void => {
      this.zone.run(() => {
        const wasReconnect = this.hasConnectedOnce;
        this.hasConnectedOnce = true;
        this.reconnectAttempts = 0;
        this.isConnected$.next(true);
        if (wasReconnect) {
          this.reconnectedSubject$.next();
        }
      });
    };

    this.eventSource.onerror = (): void => {
      this.zone.run(() => {
        this.isConnected$.next(false);
        this.eventSource?.close();
        this.eventSource = null;
        this.scheduleReconnect(queueId);
      });
    };

    this.eventSource.addEventListener('queue:called', (event: MessageEvent<string>): void => {
      this.zone.run(() => {
        try {
          const parsed: QueueCalledEvent = JSON.parse(event.data) as QueueCalledEvent;
          this.queueCalledSubject$.next(parsed);
        } catch {
          // Ignore malformed message
        }
      });
    });

    this.eventSource.addEventListener('queue:updated', (event: MessageEvent<string>): void => {
      this.zone.run(() => {
        try {
          const parsed: QueueUpdatedEvent = JSON.parse(event.data) as QueueUpdatedEvent;
          this.queueUpdatedSubject$.next(parsed);
        } catch {
          // Ignore malformed message
        }
      });
    });
  }

  private scheduleReconnect(queueId: number): void {
    if (this.reconnectTimer !== null || this.currentQueueId !== queueId) {
      return;
    }
    const delayMs = Math.min(1000 * 2 ** this.reconnectAttempts, 15_000);
    this.reconnectAttempts += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect(queueId);
    }, delayMs);
  }

  // Closes the active EventSource connection and resets stream state.
  disconnect(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.eventSource) {
      this.eventSource.close();
      this.eventSource = null;
    }
    this.currentQueueId = null;
    this.hasConnectedOnce = false;
    this.reconnectAttempts = 0;
    this.isConnected$.next(false);
  }

  // Cleans up active EventSource connections and completes subject subscriptions upon service destruction.
  ngOnDestroy(): void {
    this.disconnect();
    this.isConnected$.complete();
    this.queueCalledSubject$.complete();
    this.queueUpdatedSubject$.complete();
    this.reconnectedSubject$.complete();
  }
}
