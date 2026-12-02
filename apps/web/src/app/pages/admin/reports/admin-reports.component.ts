import { CommonModule, DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  OnInit,
  computed,
  inject,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { forkJoin } from 'rxjs';
import { Button } from 'primeng/button';
import { Tag } from 'primeng/tag';
import {
  AdminAppointment,
  AdminAuditLog,
  AdminStats,
  AdminUser,
  AppointmentStatus,
} from '@core/models';
import { AdminService } from '@core/services';
import { getErrorMessage, toDateParam } from '@core/utils';
import {
  EmptyStateComponent,
  ErrorStateComponent,
  LoadingSkeletonComponent,
} from '@shared/ui';

export type ReportDataset = 'summary' | 'appointments' | 'audit';
export type AppointmentStatusFilter = 'ALL' | AppointmentStatus;

type MonthPoint = {
  fullLabel: string;
  visits: number;
  newPatients: number;
};

type DayPoint = {
  label: string;
  scheduled: number;
  completed: number;
};

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTH_RANGES = [6, 8, 12];

function escapeCsvCell(value: string | number): string {
  const str = String(value);
  return `"${str.replace(/"/g, '""')}"`;
}

@Component({
  selector: 'app-admin-reports',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    DatePipe,
    Button,
    Tag,
    EmptyStateComponent,
    ErrorStateComponent,
    LoadingSkeletonComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './admin-reports.component.html',
  styleUrl: './admin-reports.component.scss',
})
export class AdminReportsComponent implements OnInit {
  private readonly adminService = inject(AdminService);

  readonly isLoading = signal<boolean>(true);
  readonly error = signal<string | null>(null);
  readonly stats = signal<AdminStats | null>(null);
  readonly appointments = signal<AdminAppointment[]>([]);
  readonly users = signal<AdminUser[]>([]);
  readonly auditLogs = signal<AdminAuditLog[]>([]);

  readonly dataset = signal<ReportDataset>('summary');
  readonly monthRange = signal<number>(8);
  readonly monthRanges = MONTH_RANGES;
  readonly dateFrom = signal<string>('');
  readonly dateTo = signal<string>('');
  readonly statusFilter = signal<AppointmentStatusFilter>('ALL');
  readonly auditSearch = signal<string>('');
  readonly generatedAt = signal<Date>(new Date());

  readonly monthPoints = computed<MonthPoint[]>(() => {
    const now = new Date();
    const count = this.monthRange();
    return Array.from({ length: count }, (_, index) => {
      const month = new Date(
        now.getFullYear(),
        now.getMonth() - (count - 1 - index),
        1,
      );
      const key = toDateParam(month).slice(0, 7);
      return {
        fullLabel: month.toLocaleDateString('en-US', {
          month: 'long',
          year: 'numeric',
        }),
        visits: this.appointments().filter(
          (appt) =>
            appt.status !== 'CANCELLED' &&
            appt.slot.clinicDate.slice(0, 7) === key,
        ).length,
        newPatients: this.users().filter(
          (user) =>
            user.role === 'PATIENT' &&
            toDateParam(new Date(user.createdAt)).slice(0, 7) === key,
        ).length,
      };
    });
  });

  readonly weekPoints = computed<DayPoint[]>(() => {
    const now = new Date();
    const daysSinceMonday = (now.getDay() + 6) % 7;
    return WEEKDAYS.map((label, index) => {
      const date = toDateParam(
        new Date(
          now.getFullYear(),
          now.getMonth(),
          now.getDate() - daysSinceMonday + index,
        ),
      );
      const booked = this.appointments().filter(
        (appt) =>
          appt.status !== 'CANCELLED' &&
          appt.slot.clinicDate.slice(0, 10) === date,
      );
      return {
        label,
        scheduled: booked.length,
        completed: booked.filter((appt) => appt.status === 'COMPLETED').length,
      };
    });
  });

  readonly filteredAppointments = computed<AdminAppointment[]>(() => {
    const from = this.dateFrom().trim();
    const to = this.dateTo().trim();
    const status = this.statusFilter();
    return this.appointments().filter((appt) => {
      const dateStr = appt.slot.clinicDate.slice(0, 10);
      if (from && dateStr < from) return false;
      if (to && dateStr > to) return false;
      if (status !== 'ALL' && appt.status !== status) return false;
      return true;
    });
  });

  readonly filteredAuditLogs = computed<AdminAuditLog[]>(() => {
    const from = this.dateFrom().trim();
    const to = this.dateTo().trim();
    const q = this.auditSearch().trim().toLowerCase();
    return this.auditLogs().filter((log) => {
      const dateStr = toDateParam(new Date(log.occurredAt));
      if (from && dateStr < from) return false;
      if (to && dateStr > to) return false;
      if (q) {
        const hay = [
          log.action,
          log.entityTable,
          log.description ?? '',
          log.actor?.fullName ?? '',
          log.actor?.email ?? '',
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  });

  readonly activeRowCount = computed<number>(() => {
    switch (this.dataset()) {
      case 'summary':
        return this.monthPoints().length + this.weekPoints().length;
      case 'appointments':
        return this.filteredAppointments().length;
      case 'audit':
        return this.filteredAuditLogs().length;
    }
  });

  ngOnInit(): void {
    this.loadReportData();
  }

  loadReportData(): void {
    this.isLoading.set(true);
    this.error.set(null);

    forkJoin({
      stats: this.adminService.getStats(),
      users: this.adminService.getUsers(),
      appointments: this.adminService.getAppointments(),
      auditLogs: this.adminService.getAuditLogs(),
    }).subscribe({
      next: (res) => {
        this.stats.set(res.stats.stats);
        this.users.set(res.users.users);
        this.appointments.set(res.appointments.appointments);
        this.auditLogs.set(res.auditLogs.auditLogs);
        this.generatedAt.set(new Date());
        this.isLoading.set(false);
      },
      error: (err) => {
        this.error.set(
          getErrorMessage(err, 'Failed to load clinic report data'),
        );
        this.isLoading.set(false);
      },
    });
  }

  selectDataset(dataset: ReportDataset): void {
    this.dataset.set(dataset);
  }

  clearFilters(): void {
    this.dateFrom.set('');
    this.dateTo.set('');
    this.statusFilter.set('ALL');
    this.auditSearch.set('');
  }

  buildCsvRows(): (string | number)[][] {
    const today = toDateParam(new Date());
    const activeDataset = this.dataset();

    if (activeDataset === 'summary') {
      const s = this.stats();
      if (!s) return [];
      return [
        ['ClinicQueue Executive Summary Report', today],
        [],
        ['Metric', 'Value'],
        ['Total registered users', s.totalUsers],
        ['Patients', s.totalPatients],
        ['Staff', s.totalStaff],
        ['System administrators', s.totalAdmins],
        ['Appointments today', s.todayAppointments],
        ['Lifetime appointments', s.totalAppointments],
        ['Waiting in queue', s.waitingQueueCount],
        ['In consultation', s.inConsultationCount],
        ['Audit trail events', s.totalAuditLogs],
        [],
        ['Month', 'Appointments (not cancelled)', 'New patients'],
        ...this.monthPoints().map((p) => [p.fullLabel, p.visits, p.newPatients]),
        [],
        ['This week', 'Scheduled (not cancelled)', 'Completed'],
        ...this.weekPoints().map((d) => [d.label, d.scheduled, d.completed]),
      ];
    }

    if (activeDataset === 'appointments') {
      return [
        ['ClinicQueue Appointments & Queue Activity Report', today],
        [
          'Appointment ID',
          'Clinic Date',
          'Time',
          'Patient Name',
          'Email',
          'Affiliation',
          'Ticket Number',
          'Status',
          'Reason for Visit',
        ],
        ...this.filteredAppointments().map((appt) => [
          appt.id,
          appt.slot.clinicDate.slice(0, 10),
          `${appt.slot.startTime} - ${appt.slot.endTime}`,
          appt.patient.fullName,
          appt.patient.email,
          appt.patient.affiliation,
          appt.ticketNumber ?? '—',
          appt.status,
          appt.reasonForVisit ?? '—',
        ]),
      ];
    }

    return [
      ['ClinicQueue Audit Trail Report', today],
      [
        'Log ID',
        'Timestamp',
        'Actor',
        'Actor Role',
        'Action',
        'Entity Table',
        'Entity ID',
        'Description',
      ],
      ...this.filteredAuditLogs().map((log) => [
        log.id,
        log.occurredAt,
        log.actor ? `${log.actor.fullName} (${log.actor.email})` : 'System',
        log.actor?.role ?? 'SYSTEM',
        log.action,
        log.entityTable,
        log.entityId ?? '—',
        log.description ?? '—',
      ]),
    ];
  }

  onExportCsv(): void {
    const rows = this.buildCsvRows();
    if (rows.length === 0) {
      return;
    }

    const csv = rows
      .map((row) => row.map((cell) => escapeCsvCell(cell)).join(','))
      .join('\r\n');
    const url = URL.createObjectURL(
      new Blob([csv], { type: 'text/csv;charset=utf-8' }),
    );
    const link = document.createElement('a');
    link.href = url;
    link.download = `clinicqueue-${this.dataset()}-report-${toDateParam(new Date())}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  onPrintReport(): void {
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
      window.print();
    }
  }

  statusSeverity(
    status: AppointmentStatus,
  ): 'success' | 'info' | 'warn' | 'danger' | 'secondary' {
    switch (status) {
      case 'BOOKED':
        return 'info';
      case 'COMPLETED':
        return 'success';
      case 'CANCELLED':
        return 'danger';
      case 'NO_SHOW':
      default:
        return 'secondary';
    }
  }
}
