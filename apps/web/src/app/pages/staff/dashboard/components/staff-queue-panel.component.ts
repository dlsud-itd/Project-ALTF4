import { Component, input, output } from '@angular/core';
import {
  EmptyStateComponent,
  ErrorStateComponent,
  LoadingSkeletonComponent,
} from '@shared/ui';
import {
  MissedAppointmentItem,
  QueueStatus,
  QueueTicketSummary,
  ServingTicket,
} from '@core/models';
import { Button } from 'primeng/button';

@Component({
  selector: 'app-staff-queue-panel',
  standalone: true,
  imports: [
    Button,
    EmptyStateComponent,
    ErrorStateComponent,
    LoadingSkeletonComponent,
  ],
  templateUrl: './staff-queue-panel.component.html',
  styleUrl: './staff-queue-panel.component.scss',
})
export class StaffQueuePanelComponent {
  readonly QueueStatus = QueueStatus;
  readonly isQueueActive = input.required<boolean>();
  readonly currentTicket = input.required<ServingTicket | null>();
  readonly isCalled = input.required<boolean>();
  readonly isInService = input.required<boolean>();
  readonly isCurrentTicketExpired = input<boolean>(false);
  readonly isUpdatingStatus = input.required<boolean>();
  readonly graceCountdownText = input.required<string>();
  readonly isGracePeriodAmber = input.required<boolean>();
  readonly isGracePeriodRed = input.required<boolean>();
  readonly isGeneratingQueue = input.required<boolean>();
  readonly isRecalling = input.required<boolean>();
  readonly waitingCount = input.required<number>();
  readonly averageWaitMinutes = input<number | null>(null);
  readonly callNextClosedReason = input<string | null>(null);
  readonly waitingTickets = input.required<QueueTicketSummary[]>();
  readonly missedAppointments = input<MissedAppointmentItem[]>([]);
  readonly missedActionId = input<number | null>(null);
  readonly isStatsLoading = input.required<boolean>();
  readonly hasStatsError = input.required<boolean>();

  readonly callNext = output<void>();
  readonly patientArrived = output<void>();
  readonly markNoShow = output<void>();
  readonly cancelEntry = output<void>();
  readonly complete = output<void>();
  readonly callMissedNow = output<MissedAppointmentItem>();
  readonly carryOverMissed = output<MissedAppointmentItem>();
  readonly sendRescheduleOffer = output<MissedAppointmentItem>();
  readonly retryStats = output<void>();
  readonly isReordering = input<boolean>(false);
  readonly moveTicket = output<{ entryId: number; direction: 'UP' | 'DOWN' }>();
  onCallNext(): void {
    this.callNext.emit();
  }

  onPatientArrived(): void {
    this.patientArrived.emit();
  }

  onCancelEntry(): void {
    this.cancelEntry.emit();
  }

  onComplete(): void {
    this.complete.emit();
  }

  onRetryStats(): void {
    this.retryStats.emit();
  }
}
