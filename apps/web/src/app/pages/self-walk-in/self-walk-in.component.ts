import { Component, computed, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute } from '@angular/router';
import { debounceTime, merge } from 'rxjs';
import { Button } from 'primeng/button';
import { InputText } from 'primeng/inputtext';
import { Message } from 'primeng/message';
import { QueueService, SseService } from '@core/services';
import { QueueStatus, TrackingStatusResponse } from '@core/models';
import {
  getErrorMessage,
  normalizePhMobile,
  phMobileValidator,
  requiredTextValidator,
  toPhLocalDigits,
} from '@core/utils';
import { AuthBrandComponent, AuthCardComponent } from '@shared/ui';

const NAME_PATTERN = /^\s*[\p{L}]+(?:(?:\s+|['-])[\p{L}]+)*\s*$/u;
const REFRESH_MS = 20_000;
// Groups bursts of queue events into a single status request.
const EVENT_DEBOUNCE_MS = 300;
export const SELF_WALK_IN_STORAGE_KEY = 'cq_self_walk_in';

type SavedTicket = {
  code: string;
  token: string;
  ticketNumber: string;
  queueId?: number;
};

// Ordered steps of a normal visit, shown in the progress tracker.
const TRACKER_STEPS = [
  { status: QueueStatus.WAITING, label: 'Waiting' },
  { status: QueueStatus.CALLED, label: 'Called' },
  { status: QueueStatus.IN_CONSULTATION, label: 'In consultation' },
  { status: QueueStatus.COMPLETED, label: 'Completed' },
];

const STATUS_LABELS: Record<QueueStatus, string> = {
  [QueueStatus.WAITING]: 'Waiting',
  [QueueStatus.CALLED]: "It's your turn. Please proceed to the clinic.",
  [QueueStatus.IN_CONSULTATION]: 'In consultation',
  [QueueStatus.COMPLETED]: 'Visit completed',
  [QueueStatus.NO_SHOW]: 'Marked as no-show',
  [QueueStatus.CANCELLED]: 'Cancelled',
};

const FINISHED: readonly QueueStatus[] = [
  QueueStatus.COMPLETED,
  QueueStatus.NO_SHOW,
  QueueStatus.CANCELLED,
];

// Public walk-in form a patient reaches by scanning the clinic's daily QR code.
@Component({
  selector: 'app-self-walk-in',
  standalone: true,
  imports: [
    ReactiveFormsModule,
    Button,
    InputText,
    Message,
    AuthBrandComponent,
    AuthCardComponent,
  ],
  templateUrl: './self-walk-in.component.html',
  styleUrl: './self-walk-in.component.scss',
})
export class SelfWalkInComponent implements OnInit {
  private readonly queueService = inject(QueueService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly sse = inject(SseService);
  private readonly params = inject(ActivatedRoute).snapshot.paramMap;
  private readonly code = this.params.get('code') ?? '';
  // Set when the page is opened from the texted ticket link.
  private readonly linkToken = this.params.get('token');
  readonly fromLink = this.linkToken !== null;

  readonly isChecking = signal(true);
  readonly codeError = signal<string | null>(null);
  readonly closedReason = signal<string | null>(null);
  readonly isSubmitting = signal(false);
  readonly submitError = signal<string | null>(null);
  readonly ticket = signal<SavedTicket | null>(null);
  readonly status = signal<TrackingStatusResponse | null>(null);

  // Empty for no-show and cancelled tickets, which leave the normal path.
  readonly trackerSteps = computed(() => {
    const current = TRACKER_STEPS.findIndex(
      (step) => step.status === this.status()?.status,
    );
    if (current < 0) return [];
    const completed = current === TRACKER_STEPS.length - 1;
    return TRACKER_STEPS.map((step, index) => ({
      label: step.label,
      done: index < current || completed,
      current: index === current && !completed,
    }));
  });

  readonly form = inject(FormBuilder).nonNullable.group({
    name: [
      '',
      [
        Validators.required,
        Validators.minLength(2),
        Validators.maxLength(60),
        Validators.pattern(NAME_PATTERN),
      ],
    ],
    phoneNumber: ['', [Validators.required, phMobileValidator]],
    email: ['', [Validators.email, Validators.maxLength(255)]],
    reasonForVisit: ['', [requiredTextValidator, Validators.maxLength(200)]],
  });

  ngOnInit(): void {
    merge(this.sse.queueUpdated$, this.sse.queueCalled$, this.sse.reconnected$)
      .pipe(debounceTime(EVENT_DEBOUNCE_MS), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.refreshStatus());
    this.destroyRef.onDestroy(() => this.sse.disconnect());

    const saved = this.fromLink ? null : this.readSavedTicket();
    if (this.fromLink) {
      this.openFromLink();
    } else if (saved) {
      this.ticket.set(saved);
      this.isChecking.set(false);
      this.watchQueue(saved);
      this.refreshStatus();
    } else {
      this.checkCode();
    }
    // Fallback in case the live stream drops.
    const timer = setInterval(() => this.refreshStatus(), REFRESH_MS);
    this.destroyRef.onDestroy(() => clearInterval(timer));
  }

  checkCode(): void {
    this.isChecking.set(true);
    this.codeError.set(null);
    this.queueService
      .getSelfWalkInInfo(this.code)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (info) => {
          this.closedReason.set(info.closed_reason);
          this.isChecking.set(false);
        },
        error: (err: HttpErrorResponse) => {
          this.codeError.set(
            getErrorMessage(err, 'Could not open the walk-in form. Please try again.'),
          );
          this.isChecking.set(false);
        },
      });
  }

  openFromLink(): void {
    const token = this.linkToken;
    if (!token) return;
    this.isChecking.set(true);
    this.codeError.set(null);
    this.queueService
      .trackByToken(token)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (status) => {
          const ticket: SavedTicket = {
            code: '',
            token,
            ticketNumber: status.ticket_number,
            queueId: status.queue_id,
          };
          this.ticket.set(ticket);
          this.status.set(status);
          this.watchQueue(ticket);
          this.isChecking.set(false);
        },
        error: (err: HttpErrorResponse) => {
          this.codeError.set(
            getErrorMessage(err, 'Could not open your ticket. Please try again.'),
          );
          this.isChecking.set(false);
        },
      });
  }

  retry(): void {
    if (this.fromLink) this.openFromLink();
    else this.checkCode();
  }

  onPhoneInput(event: Event): void {
    const input = event.target as HTMLInputElement;
    const digits = toPhLocalDigits(input.value);
    input.value = digits;
    this.form.controls.phoneNumber.setValue(digits ? `+63${digits}` : '');
    this.form.controls.phoneNumber.markAsDirty();
  }

  showError(name: 'name' | 'phoneNumber' | 'email' | 'reasonForVisit'): boolean {
    const control = this.form.controls[name];
    return control.touched && control.invalid;
  }

  submit(): void {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    if (this.isSubmitting()) return;

    const value = this.form.getRawValue();
    const email = value.email.trim().toLowerCase();
    this.isSubmitting.set(true);
    this.submitError.set(null);
    this.queueService
      .joinSelfWalkIn(this.code, {
        name: value.name.trim().replace(/\s+/g, ' '),
        phoneNumber: normalizePhMobile(value.phoneNumber),
        ...(email ? { email } : {}),
        reasonForVisit: value.reasonForVisit.trim(),
      })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (response) => {
          const ticket: SavedTicket = {
            code: this.code,
            token: response.tracking_token ?? '',
            ticketNumber: response.ticket_number,
            queueId: response.queue_id,
          };
          localStorage.setItem(SELF_WALK_IN_STORAGE_KEY, JSON.stringify(ticket));
          this.ticket.set(ticket);
          this.watchQueue(ticket);
          this.status.set({
            ticket_number: response.ticket_number,
            status: response.status,
            position_in_queue: response.position_in_queue,
            estimated_wait_minutes: response.estimated_wait_minutes,
          });
          this.isSubmitting.set(false);
        },
        error: (err: HttpErrorResponse) => {
          this.submitError.set(
            getErrorMessage(err, 'Could not create your ticket. Please try again.'),
          );
          this.isSubmitting.set(false);
        },
      });
  }

  refreshStatus(): void {
    const ticket = this.ticket();
    if (!ticket?.token) return;
    this.queueService
      .trackByToken(ticket.token)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (status) => this.status.set(status),
        // The ticket stays on screen; the next refresh tries again.
        error: () => undefined,
      });
  }

  statusLabel(status: QueueStatus): string {
    return STATUS_LABELS[status];
  }

  isFinished(): boolean {
    const status = this.status();
    return status !== null && FINISHED.includes(status.status);
  }

  startOver(): void {
    localStorage.removeItem(SELF_WALK_IN_STORAGE_KEY);
    this.sse.disconnect();
    this.ticket.set(null);
    this.status.set(null);
    this.form.reset();
    this.checkCode();
  }

  private watchQueue(ticket: SavedTicket): void {
    if (ticket.queueId) this.sse.subscribeToQueue(ticket.queueId);
  }

  // Kept so a reload shows the ticket again instead of an empty form. A ticket
  // saved under an earlier day's code is ignored.
  private readSavedTicket(): SavedTicket | null {
    try {
      const saved: SavedTicket | null = JSON.parse(
        localStorage.getItem(SELF_WALK_IN_STORAGE_KEY) ?? 'null',
      );
      return saved?.code === this.code ? saved : null;
    } catch {
      return null;
    }
  }
}
