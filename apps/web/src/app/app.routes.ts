import { Routes } from '@angular/router';
import {
  AuthLayoutComponent,
  PatientLayoutComponent,
  StaffLayoutComponent,
} from '@layouts';
import {
  LoginComponent,
  RegisterComponent,
  ForgotPasswordComponent,
  VerifyEmailComponent,
  MaintenanceComponent,
  SettingsComponent,
  PatientDashboardComponent,
  BookingsComponent,
  PatientBookingsHistoryComponent,
  PatientQueueComponent,
  PatientNotificationsComponent,
  SelfWalkInComponent,
  StaffDashboardComponent,
  StaffWalkInComponent,
  StaffScheduleComponent,
  StaffPastAppointmentsComponent,
  StaffNotificationsComponent,
  AdminDashboardComponent,
  AdminUsersComponent,
  AdminAppointmentsComponent,
  AdminAuditLogsComponent,
  AdminReportsComponent,
  AdminNotificationsComponent,
} from '@pages';
import { authGuard, guestGuard, roleGuard } from '@core/guards';

export const routes: Routes = [
  { path: '', redirectTo: 'login', pathMatch: 'full' },

  {
    path: '',
    component: AuthLayoutComponent,
    children: [
      {
        path: 'login',
        component: LoginComponent,
        canActivate: [guestGuard],
      },
      {
        path: 'register',
        component: RegisterComponent,
        canActivate: [guestGuard],
      },
      {
        path: 'forgot-password',
        component: ForgotPasswordComponent,
        canActivate: [guestGuard],
      },
      {
        path: 'verify-email',
        component: VerifyEmailComponent,
        canActivate: [guestGuard],
      },
      // Opened by scanning the clinic's daily QR code. No account needed.
      {
        path: 'walk-in/:code',
        component: SelfWalkInComponent,
      },
      // Link texted to a walk-in patient to reopen their ticket.
      {
        path: 'ticket/:token',
        component: SelfWalkInComponent,
      },
      {
        path: 'maintenance',
        component: MaintenanceComponent,
      },
    ],
  },

  // Protected Patient Portal (requires authentication & PATIENT role)
  {
    path: 'patient',
    component: PatientLayoutComponent,
    canActivate: [authGuard, roleGuard],
    data: { roles: ['PATIENT'] },
    children: [
      { path: '', redirectTo: 'dashboard', pathMatch: 'full' },
      { path: 'dashboard', component: PatientDashboardComponent },
      { path: 'schedule', component: BookingsComponent },
      { path: 'bookings', component: PatientBookingsHistoryComponent },
      { path: 'history', redirectTo: 'bookings', pathMatch: 'full' },
      { path: 'queue', component: PatientQueueComponent },
      { path: 'notifications', component: PatientNotificationsComponent },
      { path: 'settings', component: SettingsComponent },
      { path: 'profile', redirectTo: 'settings', pathMatch: 'full' },
    ],
  },

  // Protected Staff Operations Console (requires authentication & STAFF or ADMIN role)
  {
    path: 'staff',
    component: StaffLayoutComponent,
    canActivate: [authGuard, roleGuard],
    data: { roles: ['STAFF', 'ADMIN'] },
    children: [
      { path: '', redirectTo: 'dashboard', pathMatch: 'full' },
      { path: 'dashboard', component: StaffDashboardComponent },
      { path: 'walk-in', component: StaffWalkInComponent },
      { path: 'schedule', component: StaffScheduleComponent },
      { path: 'past-appointments', component: StaffPastAppointmentsComponent },
      { path: 'notifications', component: StaffNotificationsComponent },
      { path: 'settings', component: SettingsComponent },
      { path: 'profile', redirectTo: 'settings', pathMatch: 'full' },
    ],
  },

  // Protected Admin Portal (requires authentication & ADMIN role)
  {
    path: 'admin',
    component: StaffLayoutComponent,
    canActivate: [authGuard, roleGuard],
    data: { roles: ['ADMIN'] },
    children: [
      { path: '', redirectTo: 'dashboard', pathMatch: 'full' },
      { path: 'dashboard', component: AdminDashboardComponent },
      { path: 'users', component: AdminUsersComponent },
      { path: 'appointments', component: AdminAppointmentsComponent },
      { path: 'reports', component: AdminReportsComponent },
      { path: 'audit-logs', component: AdminAuditLogsComponent },
      { path: 'notifications', component: AdminNotificationsComponent },
      { path: 'settings', component: SettingsComponent },
    ],
  },

  // Fallback for unknown URLs
  { path: '**', redirectTo: 'login' },
];
