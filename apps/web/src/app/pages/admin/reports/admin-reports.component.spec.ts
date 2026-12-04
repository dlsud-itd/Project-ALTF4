import { provideHttpClient } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ApiConfigService } from '@core/services';
import { AdminReportsComponent } from './admin-reports.component';

describe('AdminReportsComponent', () => {
  let component: AdminReportsComponent;
  let fixture: ComponentFixture<AdminReportsComponent>;
  let httpMock: HttpTestingController;
  let apiUrl: string;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [AdminReportsComponent],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(AdminReportsComponent);
    component = fixture.componentInstance;
    httpMock = TestBed.inject(HttpTestingController);
    apiUrl = TestBed.inject(ApiConfigService).apiUrl;
    fixture.detectChanges();

    httpMock.expectOne(`${apiUrl}/admin/stats`).flush({
      stats: {
        totalUsers: 12,
        totalPatients: 9,
        totalStaff: 2,
        totalAdmins: 1,
        totalAppointments: 20,
        todayAppointments: 3,
        waitingQueueCount: 2,
        inConsultationCount: 1,
        totalAuditLogs: 50,
      },
    });
    httpMock.expectOne(`${apiUrl}/admin/users`).flush({ users: [] });
    httpMock.expectOne(`${apiUrl}/admin/appointments`).flush({
      appointments: [
        {
          id: 1,
          status: 'COMPLETED',
          createdAt: '2026-12-01T08:00:00.000Z',
          patient: {
            id: 10,
            fullName: 'Juan Dela Cruz',
            email: 'juan@dlsud.edu.ph',
            affiliation: 'STUDENT',
          },
          slot: {
            id: 5,
            clinicDate: '2026-12-01',
            startTime: '09:00',
            endTime: '09:30',
            capacity: 2,
            isBookable: true,
          },
          ticketNumber: 'A-001',
          reasonForVisit: 'Checkup',
        },
        {
          id: 2,
          status: 'CANCELLED',
          createdAt: '2026-12-02T08:00:00.000Z',
          patient: {
            id: 11,
            fullName: 'Maria Santos',
            email: 'maria@dlsud.edu.ph',
            affiliation: 'FACULTY',
          },
          slot: {
            id: 6,
            clinicDate: '2026-12-02',
            startTime: '10:00',
            endTime: '10:30',
            capacity: 2,
            isBookable: true,
          },
          ticketNumber: 'A-002',
          reasonForVisit: 'Follow-up',
        },
      ],
    });
    httpMock.expectOne(`${apiUrl}/admin/audit-logs`).flush({
      auditLogs: [
        {
          id: 100,
          actorId: 1,
          actor: {
            id: 1,
            fullName: 'Admin One',
            email: 'admin@dlsud.edu.ph',
            role: 'ADMIN',
          },
          action: 'ADMIN_USER_CREATED',
          entityTable: 'app_user',
          entityId: 10,
          description: 'Created user',
          oldValues: null,
          newValues: null,
          occurredAt: '2026-12-02T09:00:00.000Z',
        },
      ],
    });
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('builds executive summary CSV rows preserving system totals', () => {
    component.selectDataset('summary');
    const rows = component.buildCsvRows();
    expect(rows[0][0]).toBe('ClinicQueue Executive Summary Report');
    expect(rows).toContain(['Total registered users', 12]);
    expect(rows).toContain(['Audit trail events', 50]);
  });

  it('filters appointments dataset by status and date range', () => {
    component.selectDataset('appointments');
    component.statusFilter.set('COMPLETED');
    component.dateFrom.set('2026-12-01');
    component.dateTo.set('2026-12-01');

    expect(component.filteredAppointments().length).toBe(1);
    expect(component.filteredAppointments()[0].patient.fullName).toBe(
      'Juan Dela Cruz',
    );
  });

  it('filters audit logs by search query', () => {
    component.selectDataset('audit');
    component.auditSearch.set('ADMIN_USER_CREATED');

    expect(component.filteredAuditLogs().length).toBe(1);
    component.auditSearch.set('NO_MATCH');
    expect(component.filteredAuditLogs().length).toBe(0);
  });

  it('draws the visual summary with the status donut and recent bookings', () => {
    fixture.detectChanges();
    const page = fixture.nativeElement as HTMLElement;

    expect(page.querySelectorAll('.donut-slice').length).toBe(2);
    expect(page.querySelector('.donut-center strong')?.textContent).toContain('50%');
    expect(page.textContent).toContain('Maria Santos');
  });
});
