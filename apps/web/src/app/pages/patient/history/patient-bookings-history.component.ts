import {
  Component,
  computed,
  DestroyRef,
  inject,
  OnInit,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { RouterLink } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { timer } from 'rxjs';
import { ConfirmationService } from 'primeng/api';
import { Button } from 'primeng/button';
import { Tag } from 'primeng/tag';
import { Message } from 'primeng/message';
import { ConfirmDialog } from 'primeng/confirmdialog';
import { AppointmentsService, PatientAppointmentsStore } from '@core/services';
import {
  AppointmentDisplayStatus,
  AppointmentStatus,
  PatientAppointment,
} from '@core/models';
import { getErrorMessage, toDateParam } from '@core/utils';
import {
  EmptyStateComponent,
  ErrorStateComponent,
  LoadingSkeletonComponent,
} from '@shared/ui';
import { isQueueNotStarted } from '@core/utils';
import { PATIENT_APPOINTMENTS_REFRESH_INTERVAL_MS } from '@core/config/clinic.constants';

export type HistoryFilterTab =
  | 'ALL'
  | 'UPCOMING'
  | 'PAST'
  | AppointmentDisplayStatus;

export type HistoryViewMode = 'list' | 'calendar';

interface HistoryCalendarDay {
  date: string;
  dayNumber: number;
  isInMonth: boolean;
  isToday: boolean;
  isWeekend: boolean;
  appointments: PatientAppointment[];
}

const STATUS_TABS: readonly { value: HistoryFilterTab; label: string }[] = [
  { value: 'ALL', label: 'All' },
  { value: 'BOOKED', label: 'Booked' },
  { value: 'COMPLETED', label: 'Completed' },
  { value: 'NO_SHOW', label: 'No-show' },
  { value: 'CANCELLED', label: 'Cancelled' },
  { value: 'EXPIRED', label: 'Expired' },
];

type TagSeverity =
  'success' | 'info' | 'warn' | 'danger' | 'secondary' | 'contrast';

const STATUS_LABELS: Record<AppointmentDisplayStatus, string> = {
  BOOKED: 'Confirmed',
  CANCELLED: 'Cancelled',
  COMPLETED: 'Completed',
  NO_SHOW: 'No Show',
  EXPIRED: 'Expired',
};

const STATUS_SEVERITIES: Record<AppointmentDisplayStatus, TagSeverity> = {
  BOOKED: 'success',
  CANCELLED: 'danger',
  COMPLETED: 'info',
  NO_SHOW: 'secondary',
  EXPIRED: 'warn',
};

function formatTime12h(timeStr: string): string {
  if (!timeStr) return '';
  const [h, m] = timeStr.split(':').map(Number);
  const suffix = h >= 12 ? 'PM' : 'AM';
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  const minute = String(m).padStart(2, '0');
  return `${String(hour12).padStart(2, '0')}:${minute} ${suffix}`;
}

function formatTimeRange(start: string, end: string): string {
  if (!start) return '';
  const formattedStart = formatTime12h(start);
  if (!end) return formattedStart;
  const formattedEnd = formatTime12h(end);
  return `${formattedStart} - ${formattedEnd}`;
}

@Component({
  selector: 'app-patient-bookings-history',
  standalone: true,
  imports: [
    CommonModule,
    RouterLink,
    Button,
    Tag,
    Message,
    ConfirmDialog,
    EmptyStateComponent,
    ErrorStateComponent,
    LoadingSkeletonComponent,
  ],
  providers: [ConfirmationService],
  templateUrl: './patient-bookings-history.component.html',
  styleUrl: './patient-bookings-history.component.scss',
})
export class PatientBookingsHistoryComponent implements OnInit {
  private readonly appointmentsService = inject(AppointmentsService);
  private readonly appointmentsStore = inject(PatientAppointmentsStore);
  private readonly destroyRef = inject(DestroyRef);
  private readonly confirmationService = inject(ConfirmationService);

  readonly appointments = this.appointmentsStore.appointments;
  readonly isLoading = this.appointmentsStore.isLoading;
  readonly error = this.appointmentsStore.error;
  readonly activeFilter = signal<HistoryFilterTab>('ALL');
  readonly viewMode = signal<HistoryViewMode>('list');
  readonly calendarMonth = signal<Date>(
    new Date(new Date().getFullYear(), new Date().getMonth(), 1),
  );
  readonly selectedCalendarDate = signal<string | null>(null);
  readonly statusTabs = STATUS_TABS;
  readonly searchTerm = signal<string>('');
  readonly dateFilter = signal<string>('');
  readonly cancellingId = signal<number | null>(null);
  readonly archivingId = signal<number | null>(null);
  readonly actionSuccess = signal<string | null>(null);
  readonly actionError = signal<string | null>(null);

  readonly todayStr = computed(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  });

  readonly upcomingAppointments = computed(() => {
    return this.appointments().filter((appointment) =>
      this.isUpcoming(appointment),
    );
  });

  readonly pastAppointments = computed(() => {
    return this.appointments().filter(
      (appointment) => !this.isUpcoming(appointment),
    );
  });

  // Tab, then the picked date, then the search text.
  readonly filteredAppointments = computed(() => {
    const date = this.dateFilter();
    const term = this.searchTerm().trim().toLowerCase();

    return this.appointmentsForTab(this.activeFilter()).filter(
      (appointment) =>
        (!date || appointment.slot.clinicDate === date) &&
        (!term || this.searchableText(appointment).includes(term)),
    );
  });

  readonly calendarTitle = computed<string>(() =>
    this.calendarMonth().toLocaleDateString('en-US', {
      month: 'long',
      year: 'numeric',
    }),
  );

  readonly calendarDays = computed<HistoryCalendarDay[]>(() => {
    const month = this.calendarMonth();
    const year = month.getFullYear();
    const monthIndex = month.getMonth();
    const leadingDays = (month.getDay() + 6) % 7;
    const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
    const cellCount = Math.ceil((leadingDays + daysInMonth) / 7) * 7;
    const today = this.todayStr();
    const byDate = new Map<string, PatientAppointment[]>();
    for (const appt of this.filteredAppointments()) {
      const list = byDate.get(appt.slot.clinicDate) ?? [];
      list.push(appt);
      byDate.set(appt.slot.clinicDate, list);
    }

    return Array.from({ length: cellCount }, (_, index): HistoryCalendarDay => {
      const day = new Date(year, monthIndex, index - leadingDays + 1);
      const date = toDateParam(day);
      const dayOfWeek = day.getDay();
      return {
        date,
        dayNumber: day.getDate(),
        isInMonth: day.getMonth() === monthIndex,
        isToday: date === today,
        isWeekend: dayOfWeek === 0 || dayOfWeek === 6,
        appointments: byDate.get(date) ?? [],
      };
    });
  });

  readonly selectedCalendarAppointments = computed<PatientAppointment[]>(() => {
    const selected = this.selectedCalendarDate();
    if (!selected) return [];
    return this.filteredAppointments().filter(
      (appt) => appt.slot.clinicDate === selected,
    );
  });

  private appointmentsForTab(filter: HistoryFilterTab): PatientAppointment[] {
    if (filter === 'ALL') return this.appointments();
    if (filter === 'UPCOMING') return this.upcomingAppointments();
    if (filter === 'PAST') return this.pastAppointments();
    return this.appointments().filter(
      (appointment) => this.displayStatus(appointment) === filter,
    );
  }

  ticketFor(appointment: PatientAppointment): string | null {
    return (
      appointment.reservedQueueEntry?.ticketNumber ??
      appointment.ticketNumber ??
      null
    );
  }

  private searchableText(appointment: PatientAppointment): string {
    const { slot, status } = appointment;
    return [
      this.ticketFor(appointment) ?? '',
      this.formatClinicDate(slot.clinicDate),
      this.formatTimeRange(slot.startTime, slot.endTime),
      this.statusLabel(status),
    ]
      .join(' ')
      .toLowerCase();
  }

  ngOnInit(): void {
    this.loadAppointments();
    timer(
      PATIENT_APPOINTMENTS_REFRESH_INTERVAL_MS,
      PATIENT_APPOINTMENTS_REFRESH_INTERVAL_MS,
    )
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.appointmentsStore.refresh());
  }

  loadAppointments(): void {
    this.appointmentsStore.load();
  }

  setFilter(filter: HistoryFilterTab): void {
    this.activeFilter.set(filter);
  }

  setSearch(term: string): void {
    this.searchTerm.set(term);
  }

  setDateFilter(date: string): void {
    this.dateFilter.set(date);
  }

  setViewMode(mode: HistoryViewMode): void {
    this.viewMode.set(mode);
  }

  onChangeMonth(offset: number): void {
    const current = this.calendarMonth();
    this.calendarMonth.set(
      new Date(current.getFullYear(), current.getMonth() + offset, 1),
    );
  }

  onSelectCalendarDate(date: string): void {
    this.selectedCalendarDate.set(
      this.selectedCalendarDate() === date ? null : date,
    );
  }

  displayStatus(appt: PatientAppointment): AppointmentDisplayStatus {
    return appt.displayStatus ?? (this.isUnresolvedPast(appt) ? 'EXPIRED' : appt.status);
  }

  isUpcoming(appt: PatientAppointment): boolean {
    return appt.status === 'BOOKED' && !appt.slot.isExpired;
  }

  // Still marked booked after its time passed, with no recorded outcome.
  isUnresolvedPast(appt: PatientAppointment): boolean {
    return appt.status === 'BOOKED' && appt.slot.isExpired === true;
  }

  isAwaitingQueue(appt: PatientAppointment): boolean {
    return isQueueNotStarted(appt.slot.clinicDate, appt.slot.startTime);
  }

  // For example "Sat, Nov 28, 08:00 AM".
  formatReservation(appt: PatientAppointment): string {
    const [year, month, day] = appt.slot.clinicDate.split('-').map(Number);
    const date = new Date(year, month - 1, day).toLocaleDateString('en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
    });
    return `${date}, ${formatTime12h(appt.slot.startTime)}`;
  }

  canArchive(appt: PatientAppointment): boolean {
    return (
      appt.slot.isExpired === true &&
      (appt.status === 'COMPLETED' || appt.status === 'CANCELLED')
    );
  }

  getDayOfWeek(dateStr: string): string {
    if (!dateStr) return '';
    const [year, month, day] = dateStr.split('-').map(Number);
    const date = new Date(year, month - 1, day);
    return date.toLocaleDateString('en-US', { weekday: 'short' }).toUpperCase();
  }

  getDayNumber(dateStr: string): string {
    if (!dateStr) return '';
    const [, , day] = dateStr.split('-');
    return String(Number(day));
  }

  getMonthName(dateStr: string): string {
    if (!dateStr) return '';
    const [year, month, day] = dateStr.split('-').map(Number);
    const date = new Date(year, month - 1, day);
    return date.toLocaleDateString('en-US', { month: 'short' });
  }

  formatClinicDate(dateStr: string): string {
    if (!dateStr) return '';
    const [year, month, day] = dateStr.split('-').map(Number);
    const date = new Date(year, month - 1, day);
    return date.toLocaleDateString('en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  }

  formatTimeRange(startTime: string, endTime: string): string {
    return formatTimeRange(startTime, endTime);
  }

  statusLabel(status: AppointmentDisplayStatus): string {
    return STATUS_LABELS[status] ?? status;
  }

  statusSeverity(status: AppointmentDisplayStatus): TagSeverity {
    return STATUS_SEVERITIES[status] ?? 'secondary';
  }

  onCancelAppointment(appointment: PatientAppointment): void {
    this.confirmationService.confirm({
      header: 'Cancel Appointment',
      message: `Are you sure you want to cancel your consultation scheduled for ${this.formatClinicDate(appointment.slot.clinicDate)} at ${this.formatTimeRange(appointment.slot.startTime, appointment.slot.endTime)}?`,
      icon: 'pi pi-exclamation-triangle',
      acceptLabel: 'Yes, Cancel',
      rejectLabel: 'Keep Appointment',
      acceptButtonProps: { severity: 'danger' },
      rejectButtonProps: { severity: 'secondary', outlined: true },
      accept: (): void => {
        this.cancellingId.set(appointment.id);
        this.actionError.set(null);
        this.actionSuccess.set(null);

        this.appointmentsService
          .cancelAppointment(appointment.id)
          .pipe(takeUntilDestroyed(this.destroyRef))
          .subscribe({
            next: (): void => {
              this.cancellingId.set(null);
              this.actionSuccess.set('Appointment cancelled successfully.');
              this.appointmentsStore.load();
            },
            error: (err: HttpErrorResponse): void => {
              this.cancellingId.set(null);
              this.actionError.set(
                getErrorMessage(
                  err,
                  'Could not cancel the appointment. Please try again.',
                ),
              );
            },
          });
      },
    });
  }

  onArchiveAppointment(appointment: PatientAppointment): void {
    if (!this.canArchive(appointment)) {
      return;
    }

    this.confirmationService.confirm({
      header: 'Archive Booking',
      message: `Archive the ${this.formatClinicDate(appointment.slot.clinicDate)} appointment? It will be hidden from this list.`,
      icon: 'pi pi-exclamation-triangle',
      acceptLabel: 'Archive',
      rejectLabel: 'Keep Booking',
      acceptButtonProps: { severity: 'danger' },
      rejectButtonProps: { severity: 'secondary', outlined: true },
      accept: (): void => {
        this.archivingId.set(appointment.id);
        this.actionError.set(null);
        this.actionSuccess.set(null);
        this.appointmentsService
          .archiveAppointment(appointment.id)
          .pipe(takeUntilDestroyed(this.destroyRef))
          .subscribe({
            next: (): void => {
              this.archivingId.set(null);
              this.actionSuccess.set('Booking archived successfully.');
              this.appointmentsStore.load();
            },
            error: (error: HttpErrorResponse): void => {
              this.archivingId.set(null);
              this.actionError.set(
                getErrorMessage(error, 'Could not archive this booking.'),
              );
            },
          });
      },
    });
  }
}
