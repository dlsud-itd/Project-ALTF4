import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  model,
  output,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Tag } from 'primeng/tag';
import { AdminAppointment, AdminStats, AppointmentStatus } from '@core/models';

type MonthPoint = { fullLabel: string; visits: number; newPatients: number };
type DayPoint = { label: string; scheduled: number; completed: number };

const CHART = { width: 640, height: 230, left: 34, right: 12, top: 12, bottom: 26 };
// Taller than the trend chart so it fills its narrower, taller card.
const WEEK_CHART = { ...CHART, height: 400 };
const RECENT_COUNT = 5;
// Circle radius whose circumference is 100, so dash lengths are percentages.
const DONUT_RADIUS = 15.9155;
const DONUT_GAP = 0.8;

// Every slice is also named and counted in the list, so color is never the only cue.
const STATUS_SLICES: readonly {
  status: AppointmentStatus;
  label: string;
  color: string;
  icon: string;
}[] = [
  { status: 'COMPLETED', label: 'Completed', color: '#166534', icon: 'pi-check-circle' },
  { status: 'BOOKED', label: 'Booked', color: '#3b82f6', icon: 'pi-calendar' },
  { status: 'CANCELLED', label: 'Cancelled', color: '#b91c1c', icon: 'pi-ban' },
  { status: 'NO_SHOW', label: 'No-show', color: '#6b7280', icon: 'pi-user-minus' },
];

// Rounds the axis top up to a multiple of four, giving whole-number gridlines.
function axisTop(values: number[]): number {
  return Math.max(4, Math.ceil(Math.max(0, ...values) / 4) * 4);
}

const plotWidth = CHART.width - CHART.left - CHART.right;

function yFor(value: number, top: number, height = CHART.height): number {
  return CHART.top + (height - CHART.top - CHART.bottom) * (1 - value / top);
}

function gridFor(
  top: number,
  height = CHART.height,
): { value: number; y: number }[] {
  return [0, 1, 2, 3, 4].map((step) => {
    const value = (top / 4) * step;
    return { value, y: yFor(value, top, height) };
  });
}

@Component({
  selector: 'app-report-summary',
  standalone: true,
  imports: [DatePipe, FormsModule, RouterLink, Tag],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './report-summary.component.html',
  styleUrl: './report-summary.component.scss',
})
export class ReportSummaryComponent {
  readonly stats = input.required<AdminStats>();
  readonly months = input.required<MonthPoint[]>();
  readonly week = input.required<DayPoint[]>();
  readonly appointments = input.required<AdminAppointment[]>();
  readonly monthRanges = input.required<number[]>();
  readonly monthRange = model.required<number>();
  readonly showAppointments = output<void>();
  readonly showAudit = output<void>();
  readonly trendView = signal<'graph' | 'table'>('graph');
  readonly weekView = signal<'graph' | 'table'>('graph');

  readonly chart = CHART;
  readonly weekChart = WEEK_CHART;
  readonly radius = DONUT_RADIUS;
  readonly baseline = yFor(0, 1);
  readonly weekBaseline = yFor(0, 1, WEEK_CHART.height);

  readonly trend = computed(() => {
    const months = this.months();
    const top = axisTop(months.flatMap((m) => [m.visits, m.newPatients]));
    const step = plotWidth / Math.max(1, months.length - 1);
    const points = months.map((month, index) => ({
      ...month,
      short: month.fullLabel.slice(0, 3),
      x: CHART.left + step * index,
      visitsY: yFor(month.visits, top),
      patientsY: yFor(month.newPatients, top),
    }));
    const line = (key: 'visitsY' | 'patientsY'): string =>
      points.map((p, i) => `${i ? 'L' : 'M'}${p.x},${p[key]}`).join(' ');
    const last = points[points.length - 1];
    return {
      points,
      grid: gridFor(top),
      visits: line('visitsY'),
      patients: line('patientsY'),
      area: last
        ? `${line('visitsY')} L${last.x},${this.baseline} L${CHART.left},${this.baseline} Z`
        : '',
    };
  });

  readonly weekBars = computed(() => {
    const days = this.week();
    const top = axisTop(days.map((d) => d.scheduled));
    const slot = plotWidth / Math.max(1, days.length);
    const width = slot * 0.28;
    const bar = (value: number) => {
      const y = yFor(value, top, WEEK_CHART.height);
      return { y, height: this.weekBaseline - y };
    };
    return {
      width,
      grid: gridFor(top, WEEK_CHART.height),
      days: days.map((day, index) => {
        const center = CHART.left + slot * index + slot / 2;
        return {
          ...day,
          center,
          scheduledBar: { x: center - width - 1, ...bar(day.scheduled) },
          completedBar: { x: center + 1, ...bar(day.completed) },
        };
      }),
    };
  });

  readonly donut = computed(() => {
    const all = this.appointments();
    const total = all.length;
    let start = 0;
    const slices = STATUS_SLICES.map((slice) => {
      const count = all.filter((a) => a.status === slice.status).length;
      const share = total ? (count / total) * 100 : 0;
      const result = {
        ...slice,
        count,
        percent: Math.round(share),
        length: Math.max(0, share - DONUT_GAP),
        offset: 25 - start,
      };
      start += share;
      return result;
    });
    return { total, slices, completed: slices[0].percent };
  });

  readonly recent = computed<AdminAppointment[]>(() =>
    [...this.appointments()]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, RECENT_COUNT),
  );

  initial(name: string): string {
    return name.trim().charAt(0).toUpperCase();
  }

  total(values: number[]): number {
    return values.reduce((sum, value) => sum + value, 0);
  }

  monthTotal(key: 'visits' | 'newPatients'): number {
    return this.total(this.months().map((month) => month[key]));
  }

  weekTotal(key: 'scheduled' | 'completed'): number {
    return this.total(this.week().map((day) => day[key]));
  }

  statusLabel(status: AppointmentStatus): string {
    return STATUS_SLICES.find((s) => s.status === status)?.label ?? status;
  }

  statusSeverity(
    status: AppointmentStatus,
  ): 'success' | 'info' | 'danger' | 'secondary' {
    if (status === 'COMPLETED') return 'success';
    if (status === 'BOOKED') return 'info';
    return status === 'CANCELLED' ? 'danger' : 'secondary';
  }
}
