import {
  DestroyRef,
  Injectable,
  computed,
  inject,
  signal,
} from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  AbstractControl,
  FormBuilder,
  ValidationErrors,
  Validators,
} from '@angular/forms';
import { interval, merge } from 'rxjs';
import {
  AppointmentsService,
  AuthService,
  QueueService,
  SseService,
} from '@core/services';
import {
  AppointmentStatus,
  MissedAppointmentItem,
  QueueStatus,
  QueueStatusResponse,
  QueueTicketSummary,
  ServingTicket,
} from '@core/models';
import { AppConfirmService } from '@core/services';
import { getErrorMessage } from '@core/utils';
import { NoticeVariant } from '@shared/ui';
import { StaffDashboardQueueActions } from './staff-dashboard-queue-actions';
import { StaffAppointmentRow } from '../data/staff-dashboard.data';

const HTTP_NOT_FOUND = 404;
const APPOINTMENT_REFRESH_INTERVAL_MS = 30_000;
const SSE_POLL_FALLBACK_INTERVAL_MS = 12_000;
const UPCOMING_APPOINTMENT_STATUS: AppointmentStatus = 'BOOKED';
const NOTES_MAX_LENGTH = 500;
const ROOM_MAX_LENGTH = 60;
const PROVIDER_MAX_LENGTH = 60;
const NOTICE_DURATION_MS = 5000;

type DashboardNotice = {
  message: string;
  variant: NoticeVariant;
};

// Rejects values that are empty or only whitespace.
function notBlank(control: AbstractControl<string>): ValidationErrors | null {
  return control.value.trim().length > 0 ? null : { required: true };
}

function formatClinicDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

const QUEUE_NOT_FOUND_CODE = 'QUEUE_NOT_FOUND';
const SECONDS_PER_MINUTE = 60;
const MILLISECONDS_PER_SECOND = 1000;
const AMBER_THRESHOLD_SECONDS = 60;
const RED_THRESHOLD_SECONDS = 15;

@Injectable()
export class StaffDashboardFacade {
  private readonly authService = inject(AuthService);
  private readonly appointmentsService = inject(AppointmentsService);
  private readonly queueService = inject(QueueService);
  private readonly sseService = inject(SseService);
  private readonly confirmService = inject(AppConfirmService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly formBuilder = inject(FormBuilder);
  readonly queueId = signal<number>(1);
  readonly counterNumber = signal<number>(1);
  readonly currentTicket = signal<ServingTicket | null>(null);
  readonly currentTimeMs = signal<number>(Date.now());
  readonly gracePeriodMs = signal<number>(0);
  readonly waitingCount = signal<number>(0);
  readonly waitingTickets = signal<QueueTicketSummary[]>([]);
  readonly missedAppointments = signal<MissedAppointmentItem[]>([]);
  readonly isClosingQueue = signal<boolean>(false);
  readonly missedActionId = signal<number | null>(null);
  readonly completedCount = signal<number>(0);
  readonly noShowCount = signal<number>(0);
  readonly averageWaitMinutes = signal<number | null>(null);
  readonly isGeneratingQueue = signal<boolean>(false);
  readonly isRecalling = signal<boolean>(false);
  readonly isUpdatingStatus = signal<boolean>(false);
  readonly isCallNextDialogOpen = signal<boolean>(false);
  readonly isCompleteDialogOpen = signal<boolean>(false);
  readonly isStatusDialogOpen = signal<boolean>(false);
  readonly statusDialogStatus = signal<
    QueueStatus.NO_SHOW | QueueStatus.CANCELLED | null
  >(null);
  readonly defaultNoticeVariant = NoticeVariant.INFO;
  readonly notesMaxLength = NOTES_MAX_LENGTH;
  readonly roomMaxLength = ROOM_MAX_LENGTH;
  readonly providerMaxLength = PROVIDER_MAX_LENGTH;
  readonly notice = signal<DashboardNotice | null>(null);
  readonly callNextError = signal<string | null>(null);
  readonly completeError = signal<string | null>(null);
  readonly completeTicketNumber = signal<string>('');
  readonly statusDialogError = signal<string | null>(null);
  readonly statusDialogTicketNumber = signal<string>('');
  readonly callNextForm = this.formBuilder.nonNullable.group({
    room: ['', [notBlank, Validators.maxLength(ROOM_MAX_LENGTH)]],
    provider: ['', [notBlank, Validators.maxLength(PROVIDER_MAX_LENGTH)]],
  });
  readonly completeNotes = this.formBuilder.nonNullable.control('', [
    Validators.maxLength(NOTES_MAX_LENGTH),
  ]);
  readonly appointments = signal<StaffAppointmentRow[]>([]);
  readonly pastAppointments = signal<StaffAppointmentRow[]>([]);
  readonly expiredTicketNumbers = signal<Set<string>>(new Set());
  readonly isAppointmentsLoading = signal<boolean>(false);
  readonly hasAppointmentsError = signal<boolean>(false);
  readonly hasAppointments = computed(
    (): boolean =>
      this.appointments().length > 0 || this.pastAppointments().length > 0,
  );
  readonly isQueueActive = signal<boolean>(true);
  readonly callNextClosedReason = signal<string | null>(null);

  readonly isStatsLoading = signal<boolean>(true);
  readonly hasStatsError = signal<boolean>(false);
  serverClockOffsetMs = 0;
  expirationRequestEntryId: number | null = null;
  private noticeTimeoutId: ReturnType<typeof setTimeout> | null = null;
  private readonly actions = new StaffDashboardQueueActions(
    this,
    this.authService,
    this.queueService,
  );

  initialize(): void {
    this.listenForSseEvents();
    interval(MILLISECONDS_PER_SECOND)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((): void => this.refreshGracePeriod());
    interval(APPOINTMENT_REFRESH_INTERVAL_MS)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((): void => {
        this.loadAppointments();
        this.refreshClinicHours();
      });
    interval(SSE_POLL_FALLBACK_INTERVAL_MS)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((): void => {
        if (!this.sseService.isConnected) {
          this.loadQueueStatus();
        }
      });
    this.destroyRef.onDestroy(() => this.sseService.disconnect());
    this.destroyRef.onDestroy(() => this.clearNoticeTimer());

    this.queueService.getTodayQueue().subscribe({
      next: (todayQueue): void => {
        if (todayQueue?.id) {
          this.queueId.set(todayQueue.id);
        }
        this.sseService.subscribeToQueue(this.queueId());
        this.loadAppointments();
        this.loadQueueStatus();
      },
      error: (): void => {
        this.sseService.subscribeToQueue(this.queueId());
        this.loadAppointments();
        this.loadQueueStatus();
      },
    });
  }

  private listenForSseEvents(): void {
    merge(
      this.sseService.queueUpdated$,
      this.sseService.queueCalled$,
      this.sseService.reconnected$,
    )
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.loadQueueStatus();
        this.loadAppointments();
      });
  }

  loadAppointments(): void {
    this.isAppointmentsLoading.set(true);
    this.hasAppointmentsError.set(false);
    this.appointmentsService.getAppointments().subscribe({
      next: (response): void => {
        const today = formatClinicDate(new Date());
        const seenSingleCapacitySlots = new Set<number>();
        this.appointments.set(
          response.appointments
            .filter((appointment) => {
              if (
                appointment.status !== UPCOMING_APPOINTMENT_STATUS ||
                appointment.slot.clinicDate < today ||
                Boolean(appointment.slot.isExpired)
              ) {
                return false;
              }
              if (appointment.slot.capacity <= 1) {
                if (seenSingleCapacitySlots.has(appointment.slot.id)) {
                  return false;
                }
                seenSingleCapacitySlots.add(appointment.slot.id);
              }
              return true;
            })
            .map((appointment): StaffAppointmentRow => ({
              id: appointment.id,
              patientName: appointment.patient.fullName,
              ticketNumber:
                appointment.reservedQueueEntry?.ticketNumber ?? null,
              clinicDate: appointment.slot.clinicDate,
              startTime: appointment.slot.startTime,
              endTime: appointment.slot.endTime,
              status: appointment.status,
            }))
            .sort(
              (first, second) =>
                first.clinicDate.localeCompare(second.clinicDate) ||
                first.startTime.localeCompare(second.startTime),
            ),
        );
        this.expiredTicketNumbers.set(
          new Set(
            response.appointments
              .filter(
                (appointment) =>
                  (appointment.displayStatus ?? appointment.status) ===
                    'EXPIRED' ||
                  (appointment.status === 'BOOKED' &&
                    Boolean(appointment.slot.isExpired)),
              )
              .map(
                (appointment) =>
                  appointment.reservedQueueEntry?.ticketNumber ??
                  appointment.ticketNumber ??
                  null,
              )
              .filter((ticket): ticket is string => Boolean(ticket)),
          ),
        );
        this.pastAppointments.set(
          response.appointments
            .filter(
              (appointment) =>
                appointment.status !== UPCOMING_APPOINTMENT_STATUS ||
                appointment.slot.clinicDate < today ||
                Boolean(appointment.slot.isExpired),
            )
            .map((appointment): StaffAppointmentRow => ({
              id: appointment.id,
              patientName: appointment.patient.fullName,
              clinicDate: appointment.slot.clinicDate,
              startTime: appointment.slot.startTime,
              endTime: appointment.slot.endTime,
              status: appointment.displayStatus ?? appointment.status,
            }))
            .sort(
              (first, second) =>
                second.clinicDate.localeCompare(first.clinicDate) ||
                second.startTime.localeCompare(first.startTime),
            ),
        );
        this.isAppointmentsLoading.set(false);
      },
      error: (error: HttpErrorResponse): void => {
        console.error('Could not load appointments.', error);
        this.hasAppointmentsError.set(true);
        this.isAppointmentsLoading.set(false);
      },
    });
  }

  loadQueueStatus(): void {
    this.isStatsLoading.set(true);
    this.hasStatsError.set(false);

    this.queueService.getStaffQueueStatus(this.queueId()).subscribe({
      next: (response: QueueStatusResponse): void => {
        const currentTicket = response.currently_serving;
        this.serverClockOffsetMs =
          new Date(response.server_time).getTime() - Date.now();
        this.currentTimeMs.set(Date.now() + this.serverClockOffsetMs);
        this.gracePeriodMs.set(response.grace_period_ms ?? 0);
        this.isQueueActive.set(response.is_active);
        this.callNextClosedReason.set(response.call_next_closed_reason ?? null);
        this.currentTicket.set(currentTicket);
        this.waitingCount.set(response.total_waiting ?? 0);
        this.waitingTickets.set(response.waiting_tickets ?? []);
        this.missedAppointments.set(response.missed_appointments ?? []);
        this.completedCount.set(response.total_completed_today ?? 0);
        this.noShowCount.set(response.total_no_shows_today ?? 0);
        this.averageWaitMinutes.set(response.avg_wait_time_minutes ?? null);
        const newlyNoShowTickets = response.newly_no_show_ticket_numbers ?? [];
        if (newlyNoShowTickets.length > 0) {
          this.showNotice(
            `${newlyNoShowTickets[newlyNoShowTickets.length - 1]} was marked as no-show.`,
            NoticeVariant.WARNING,
          );
        }
        if (
          this.expirationRequestEntryId !== null &&
          this.expirationRequestEntryId !== currentTicket?.queue_entry_id
        ) {
          this.expirationRequestEntryId = null;
        }
        this.isStatsLoading.set(false);
        this.refreshGracePeriod();
      },
      error: (error: HttpErrorResponse): void => {
        if (this.isQueueNotFound(error)) {
          this.isQueueActive.set(false);
        } else {
          console.error('Could not load queue status.', error);
          this.hasStatsError.set(true);
        }
        this.isStatsLoading.set(false);
      },
    });
  }

  // Updates Call Next when the clinic opens or closes, without showing the
  // loading state. A failed check is left for the server to enforce.
  private refreshClinicHours(): void {
    this.queueService.getStaffQueueStatus(this.queueId()).subscribe({
      next: (response: QueueStatusResponse): void =>
        this.callNextClosedReason.set(response.call_next_closed_reason ?? null),
      error: (): void => undefined,
    });
  }

  private isQueueNotFound(error: HttpErrorResponse): boolean {
    const body = error.error as { code?: unknown } | null;
    return (
      error.status === HTTP_NOT_FOUND && body?.code === QUEUE_NOT_FOUND_CODE
    );
  }

  readonly graceRemainingSeconds = computed((): number => {
    const ticket = this.currentTicket();
    if (
      ticket?.status !== QueueStatus.CALLED ||
      (!ticket.grace_expires_at && !ticket.called_at)
    ) {
      return 0;
    }

    const deadline = ticket.grace_expires_at
      ? new Date(ticket.grace_expires_at).getTime()
      : new Date(ticket.called_at!).getTime() + this.gracePeriodMs();
    return Math.max(
      0,
      Math.ceil((deadline - this.currentTimeMs()) / MILLISECONDS_PER_SECOND),
    );
  });
  readonly graceCountdownText = computed((): string => {
    const seconds = this.graceRemainingSeconds();
    return `${String(Math.floor(seconds / SECONDS_PER_MINUTE)).padStart(2, '0')}:${String(seconds % SECONDS_PER_MINUTE).padStart(2, '0')}`;
  });
  readonly isGracePeriodAmber = computed(
    (): boolean =>
      this.graceRemainingSeconds() <= AMBER_THRESHOLD_SECONDS &&
      this.graceRemainingSeconds() > RED_THRESHOLD_SECONDS,
  );
  readonly isGracePeriodRed = computed(
    (): boolean =>
      this.currentTicket()?.status === QueueStatus.CALLED &&
      this.graceRemainingSeconds() <= RED_THRESHOLD_SECONDS,
  );
  readonly isCalled = computed(
    (): boolean => this.currentTicket()?.status === QueueStatus.CALLED,
  );
  readonly isInService = computed(
    (): boolean => this.currentTicket()?.status === QueueStatus.IN_CONSULTATION,
  );
  readonly isCurrentTicketExpired = computed((): boolean => {
    const ticket = this.currentTicket();
    return ticket ? this.expiredTicketNumbers().has(ticket.ticket_number) : false;
  });

  refreshGracePeriod(): void {
    this.actions.refreshGracePeriod();
  }

  onPatientArrived(): void {
    this.actions.onPatientArrived();
  }

  onCallNext(): void {
    this.actions.onCallNext();
  }

  onCancelCallNext(): void {
    this.actions.onCancelCallNext();
  }

  onCallNextVisibleChange(isVisible: boolean): void {
    this.actions.onCallNextVisibleChange(isVisible);
  }

  onConfirmCallNext(): void {
    this.actions.onConfirmCallNext();
  }

  onRecallCurrent(): void {
    this.actions.onRecallCurrent();
  }

  onComplete(): void {
    this.actions.onComplete();
  }

  onCancelComplete(): void {
    this.actions.onCancelComplete();
  }

  onCompleteVisibleChange(isVisible: boolean): void {
    this.actions.onCompleteVisibleChange(isVisible);
  }

  onConfirmComplete(): void {
    this.actions.onConfirmComplete();
  }

  onCancelEntry(): void {
    this.actions.onCancelEntry();
  }

  onCancelStatusAction(): void {
    this.actions.onCancelStatusAction();
  }

  onStatusDialogVisibleChange(isVisible: boolean): void {
    this.actions.onStatusDialogVisibleChange(isVisible);
  }

  onConfirmStatusAction(): void {
    this.actions.onConfirmStatusAction();
  }

  onCloseQueue(): void {
    if (!this.isQueueActive() || this.isClosingQueue()) {
      return;
    }
    this.confirmService.confirmWarning({
      header: 'Close Queue for Today',
      message:
        'Close the queue for new check-ins and walk-ins? Unserved patients will be moved to Needs Reschedule.',
      acceptLabel: 'Close Queue',
      rejectLabel: 'Cancel',
      accept: () => {
        this.isClosingQueue.set(true);
        this.queueService.closeQueue(this.queueId()).subscribe({
          next: (res) => {
            this.isClosingQueue.set(false);
            this.isQueueActive.set(res.is_open);
            this.loadQueueStatus();
            this.loadAppointments();
            this.showNotice(
              res.message || 'The queue is closed for today.',
              NoticeVariant.INFO,
            );
          },
          error: (err: HttpErrorResponse) => {
            this.isClosingQueue.set(false);
            this.showNotice(
              getErrorMessage(err, 'Could not close the queue.'),
              NoticeVariant.ERROR,
            );
          },
        });
      },
    });
  }

  onReopenQueue(): void {
    if (this.isQueueActive() || this.isClosingQueue()) {
      return;
    }
    this.confirmService.confirmWarning({
      header: 'Reopen Queue for Today',
      message:
        'Accept check-ins and walk-ins again? Cancelled tickets and bookings marked for rescheduling stay as they are.',
      acceptLabel: 'Reopen Queue',
      rejectLabel: 'Cancel',
      accept: () => {
        this.isClosingQueue.set(true);
        this.queueService.reopenQueue(this.queueId()).subscribe({
          next: (res) => {
            this.isClosingQueue.set(false);
            this.isQueueActive.set(res.is_open);
            this.loadQueueStatus();
            this.loadAppointments();
            this.showNotice(res.message, NoticeVariant.SUCCESS);
          },
          error: (err: HttpErrorResponse) => {
            this.isClosingQueue.set(false);
            this.showNotice(
              getErrorMessage(err, 'Could not reopen the queue.'),
              NoticeVariant.ERROR,
            );
          },
        });
      },
    });
  }

  readonly isReordering = signal(false);

  onMoveTicket(move: { entryId: number; direction: 'UP' | 'DOWN' }): void {
    if (this.isReordering()) return;
    this.isReordering.set(true);
    this.queueService
      .moveEntry(this.queueId(), move.entryId, move.direction)
      .subscribe({
        next: () => {
          this.isReordering.set(false);
          this.loadQueueStatus();
        },
        error: (err: HttpErrorResponse) => {
          this.isReordering.set(false);
          this.loadQueueStatus();
          this.showNotice(
            getErrorMessage(err, 'Could not reorder the queue.'),
            NoticeVariant.ERROR,
          );
        },
      });
  }

  onCallMissedNow(appt: MissedAppointmentItem): void {
    if (this.missedActionId() !== null) return;
    const room = this.callNextForm.controls.room.value.trim() || 'Counter 1';
    const provider =
      this.callNextForm.controls.provider.value.trim() || 'Dr. Maria Santos, MD';
    this.missedActionId.set(appt.appointment_id);
    this.queueService
      .callMissedNow(this.queueId(), appt.appointment_id, { room, provider })
      .subscribe({
        next: () => {
          this.missedActionId.set(null);
          this.loadQueueStatus();
          this.loadAppointments();
          this.showNotice(
            `Called ${appt.patient_name}.`,
            NoticeVariant.SUCCESS,
          );
        },
        error: (err: HttpErrorResponse) => {
          this.missedActionId.set(null);
          this.showNotice(
            getErrorMessage(err, 'Could not call this patient now.'),
            NoticeVariant.ERROR,
          );
        },
      });
  }

  onCarryOverMissed(appt: MissedAppointmentItem): void {
    if (this.missedActionId() !== null) return;
    this.missedActionId.set(appt.appointment_id);
    this.queueService
      .carryOverMissed(this.queueId(), appt.appointment_id)
      .subscribe({
        next: (res) => {
          this.missedActionId.set(null);
          this.loadQueueStatus();
          this.loadAppointments();
          this.showNotice(
            res.carriedOver
              ? `${appt.patient_name} carried over to the next open slot today.`
              : 'No open slot left today. Please send a reschedule offer instead.',
            res.carriedOver ? NoticeVariant.SUCCESS : NoticeVariant.WARNING,
          );
        },
        error: (err: HttpErrorResponse) => {
          this.missedActionId.set(null);
          this.showNotice(
            getErrorMessage(err, 'Could not carry over appointment.'),
            NoticeVariant.ERROR,
          );
        },
      });
  }

  onSendRescheduleOffer(appt: MissedAppointmentItem): void {
    if (this.missedActionId() !== null) return;
    this.missedActionId.set(appt.appointment_id);
    this.queueService
      .sendRescheduleOffer(this.queueId(), appt.appointment_id)
      .subscribe({
        next: () => {
          this.missedActionId.set(null);
          this.loadQueueStatus();
          this.loadAppointments();
          this.showNotice(
            `Reschedule offer sent to ${appt.patient_name}.`,
            NoticeVariant.SUCCESS,
          );
        },
        error: (err: HttpErrorResponse) => {
          this.missedActionId.set(null);
          this.showNotice(
            getErrorMessage(err, 'Could not send reschedule offer.'),
            NoticeVariant.ERROR,
          );
        },
      });
  }

  onRetryAppointments(): void {
    this.loadAppointments();
  }

  // Clears the stats error so the queue numbers can load again.
  onRetryStats(): void {
    this.hasStatsError.set(false);
    this.loadQueueStatus();
  }

  onDismissNotice(): void {
    this.clearNotice();
  }

  showNotice(message: string, variant: NoticeVariant): void {
    this.clearNoticeTimer();
    this.notice.set({ message, variant });
    this.noticeTimeoutId = setTimeout(
      (): void => this.clearNotice(),
      NOTICE_DURATION_MS,
    );
  }

  clearNotice(): void {
    this.clearNoticeTimer();
    this.notice.set(null);
  }

  private clearNoticeTimer(): void {
    if (this.noticeTimeoutId !== null) {
      clearTimeout(this.noticeTimeoutId);
      this.noticeTimeoutId = null;
    }
  }
}
