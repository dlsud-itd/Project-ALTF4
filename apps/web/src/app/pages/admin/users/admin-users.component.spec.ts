import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ConfirmationService } from 'primeng/api';
import { AdminUser } from '@core/models';
import { ApiConfigService, AuthService } from '@core/services';
import { AdminUsersComponent } from './admin-users.component';

describe('AdminUsersComponent', () => {
  let component: AdminUsersComponent;
  let fixture: ComponentFixture<AdminUsersComponent>;
  let httpMock: HttpTestingController;
  let apiUrl: string;

  const activeUserWithBookings: AdminUser = {
    id: 50,
    fullName: 'Patient With Booking',
    email: 'booked@dlsud.edu.ph',
    phoneNumber: '09171234567',
    role: 'PATIENT',
    affiliation: 'STUDENT',
    isActive: true,
    createdAt: '2026-11-01T00:00:00.000Z',
    appointmentCount: 1,
    queueCount: 1,
    activeBookingCount: 1,
  };

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [AdminUsersComponent],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        ConfirmationService,
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(AdminUsersComponent);
    component = fixture.componentInstance;
    httpMock = TestBed.inject(HttpTestingController);
    apiUrl = TestBed.inject(ApiConfigService).apiUrl;
    fixture.detectChanges();

    httpMock
      .expectOne(`${apiUrl}/admin/users`)
      .flush({ users: [activeUserWithBookings] });
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('disables suspension and warns when user has active bookings', () => {
    expect(component.cannotDeactivate(activeUserWithBookings)).toBeTrue();
    component.toggleActive(activeUserWithBookings);
    expect(component.notice()?.message).toContain('active booking');
  });

  it('disables isActive control in edit modal for users with active bookings', () => {
    component.openEditModal(activeUserWithBookings);
    expect(component.editForm.controls.isActive.disabled).toBeTrue();
  });

  it('blocks non-@dlsud.edu.ph email addresses in the create user form', () => {
    component.openCreateModal();
    component.createForm.patchValue({
      fullName: 'External Account',
      email: 'external@gmail.com',
      phoneNumber: '09171234567',
      password: 'Password123!',
    });

    expect(component.createForm.controls.email.errors?.['dlsudDomain']).toBeTrue();
    expect(component.createForm.invalid).toBeTrue();
    component.submitCreate();
    httpMock.expectNone(`${apiUrl}/admin/users`);

    component.createForm.patchValue({ email: 'nurse@dlsud.edu.ph' });
    expect(component.createForm.controls.email.errors).toBeNull();
    expect(component.createForm.valid).toBeTrue();
  });

  it('disables role selection when editing own admin account and omits blank phoneNumber to keep current', () => {
    const authService = TestBed.inject(AuthService);
    const adminSelf: AdminUser = {
      id: 1,
      fullName: 'Admin Self',
      email: 'admin@dlsud.edu.ph',
      phoneNumber: '+639171112222',
      role: 'ADMIN',
      affiliation: 'STAFF',
      isActive: true,
      createdAt: '2026-11-01T00:00:00.000Z',
    };
    authService.currentUser.set({
      id: 1,
      fullName: 'Admin Self',
      email: 'admin@dlsud.edu.ph',
      role: 'ADMIN',
      isActive: true,
    });

    component.openEditModal(adminSelf);
    expect(component.editForm.controls.role.disabled).toBeTrue();
    expect(component.editForm.controls.phoneNumber.value).toBe('');
    expect(component.editForm.valid).toBeTrue();

    component.submitEdit();
    const req = httpMock.expectOne(`${apiUrl}/admin/users/1`);
    expect(req.request.method).toBe('PATCH');
    expect(req.request.body.phoneNumber).toBeUndefined();
    req.flush({ message: 'User updated successfully', user: adminSelf });

    httpMock
      .expectOne(`${apiUrl}/admin/users`)
      .flush({ users: [adminSelf, activeUserWithBookings] });
  });
});
