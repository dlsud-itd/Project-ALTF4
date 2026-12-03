import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import {
  AbstractControl,
  FormBuilder,
  FormsModule,
  ReactiveFormsModule,
  ValidationErrors,
  Validators,
} from '@angular/forms';
import { Button } from 'primeng/button';
import { Dialog } from 'primeng/dialog';
import { InputText } from 'primeng/inputtext';
import { Tag } from 'primeng/tag';
import { AdminService, AppConfirmService, AuthService } from '@core/services';
import { AccessRole, ClinicAffiliation, AdminUser } from '@core/models';
import {
  EmptyStateComponent,
  ErrorStateComponent,
  LoadingSkeletonComponent,
  NoticeComponent,
  NoticeVariant,
  PaginatorComponent,
  ViewToggleComponent,
  DataViewMode,
} from '@shared/ui';
import {
  getErrorMessage,
  normalizePhMobile,
  PH_MOBILE_E164_REGEX,
  phMobileValidator,
  toPhLocalDigits,
} from '@core/utils';

type RoleFilter = 'ALL' | 'PATIENT' | 'STAFF' | 'ADMIN';
type StatusFilter = 'ALL' | 'ACTIVE' | 'INACTIVE';
type TagSeverity = 'success' | 'info' | 'warn' | 'danger' | 'secondary' | 'contrast';

const DLSUD_EMAIL_REGEX = /^[a-zA-Z0-9._%+-]+@dlsud\.edu\.ph$/i;

function dlsudEmailValidator(
  control: AbstractControl<string>,
): ValidationErrors | null {
  const value = (control.value ?? '').trim();
  if (!value) {
    return null;
  }
  return DLSUD_EMAIL_REGEX.test(value) ? null : { dlsudDomain: true };
}

@Component({
  selector: 'app-admin-users',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    ReactiveFormsModule,
    Button,
    Dialog,
    InputText,
    Tag,
    EmptyStateComponent,
    ErrorStateComponent,
    LoadingSkeletonComponent,
    NoticeComponent,
    PaginatorComponent,
    ViewToggleComponent,
  ],
  templateUrl: './admin-users.component.html',
  styleUrl: './admin-users.component.scss',
})
export class AdminUsersComponent implements OnInit {
  private readonly adminService = inject(AdminService);
  private readonly authService = inject(AuthService);
  private readonly confirmService = inject(AppConfirmService);
  private readonly fb = inject(FormBuilder);

  readonly users = signal<AdminUser[]>([]);
  readonly isLoading = signal<boolean>(true);
  readonly error = signal<string | null>(null);
  readonly notice = signal<{ message: string; variant: NoticeVariant } | null>(null);

  // Filters & layout state
  readonly searchQuery = signal<string>('');
  readonly roleFilter = signal<RoleFilter>('ALL');
  readonly statusFilter = signal<StatusFilter>('ALL');
  readonly viewMode = signal<DataViewMode>('table');

  // Pagination state
  readonly first = signal<number>(0);
  readonly rows = signal<number>(10);

  // Modals state
  readonly isCreateModalOpen = signal<boolean>(false);
  readonly isEditModalOpen = signal<boolean>(false);
  readonly showPassword = signal<boolean>(false);
  readonly isSubmitting = signal<boolean>(false);
  readonly modalError = signal<string | null>(null);
  readonly editingUser = signal<AdminUser | null>(null);

  readonly currentUserId = computed<number | null>(() => {
    return this.authService.currentUser()?.id ?? null;
  });

  // Create Form
  readonly createForm = this.fb.group({
    fullName: ['', [Validators.required, Validators.maxLength(150)]],
    email: [
      '',
      [
        Validators.required,
        Validators.email,
        Validators.maxLength(254),
        dlsudEmailValidator,
      ],
    ],
    phoneNumber: ['', [Validators.required, phMobileValidator, Validators.maxLength(30)]],
    role: [AccessRole.PATIENT, [Validators.required]],
    affiliation: [ClinicAffiliation.STUDENT, [Validators.required]],
  });

  // Edit Form
  readonly editForm = this.fb.group({
    fullName: ['', [Validators.required, Validators.maxLength(150)]],
    email: ['', [Validators.required, Validators.email, Validators.maxLength(254)]],
    phoneNumber: ['', [phMobileValidator, Validators.maxLength(30)]],
    password: ['', [Validators.minLength(6)]],
    role: [AccessRole.PATIENT, [Validators.required]],
    affiliation: [ClinicAffiliation.STUDENT, [Validators.required]],
    isActive: [true],
  });

  readonly availableRoles = [
    { label: 'Patient', value: AccessRole.PATIENT },
    { label: 'Staff Member', value: AccessRole.STAFF },
    { label: 'Administrator', value: AccessRole.ADMIN },
  ];

  readonly availableAffiliations = [
    { label: 'Student', value: ClinicAffiliation.STUDENT },
    { label: 'Faculty', value: ClinicAffiliation.FACULTY },
    { label: 'Staff', value: ClinicAffiliation.STAFF },
  ];

  readonly filteredUsers = computed<AdminUser[]>(() => {
    const query = this.searchQuery().trim().toLowerCase();
    const role = this.roleFilter();
    const status = this.statusFilter();
    let list = this.users();

    if (role !== 'ALL') {
      list = list.filter((u) => u.role === role);
    }

    if (status === 'ACTIVE') {
      list = list.filter((u) => u.isActive);
    } else if (status === 'INACTIVE') {
      list = list.filter((u) => !u.isActive);
    }

    if (query) {
      list = list.filter(
        (u) =>
          u.fullName.toLowerCase().includes(query) ||
          u.email.toLowerCase().includes(query),
      );
    }

    // A to Z by name; people sharing a name are ordered by email.
    return [...list].sort(
      (a, b) =>
        a.fullName.localeCompare(b.fullName, undefined, { sensitivity: 'base' }) ||
        a.email.localeCompare(b.email),
    );
  });

  readonly pagedUsers = computed<AdminUser[]>(() => {
    const list = this.filteredUsers();
    const offset = this.first();
    const size = this.rows();
    return list.slice(offset, offset + size);
  });

  // The field shows a fixed +63, so it takes only the 10 digits that follow.
  onPhoneInput(event: Event, control: AbstractControl): void {
    const input = event.target as HTMLInputElement;
    const digits = toPhLocalDigits(input.value);
    input.value = digits;
    control.setValue(digits ? `+63${digits}` : '');
    control.markAsDirty();
  }

  ngOnInit(): void {
    this.loadUsers();
  }

  loadUsers(): void {
    this.isLoading.set(true);
    this.error.set(null);

    this.adminService.getUsers().subscribe({
      next: (res) => {
        this.users.set(res.users);
        this.isLoading.set(false);
      },
      error: (err) => {
        this.error.set(getErrorMessage(err, 'Failed to retrieve user registry'));
        this.isLoading.set(false);
      },
    });
  }

  setRoleFilter(filter: RoleFilter): void {
    this.roleFilter.set(filter);
    this.first.set(0);
  }

  setStatusFilter(filter: StatusFilter): void {
    this.statusFilter.set(filter);
    this.first.set(0);
  }

  onSearchChange(query: string): void {
    this.searchQuery.set(query);
    this.first.set(0);
  }

  openCreateModal(): void {
    this.modalError.set(null);
    this.showPassword.set(false);
    this.createForm.reset({
      fullName: '',
      email: '',
      phoneNumber: '',
      role: AccessRole.PATIENT,
      affiliation: ClinicAffiliation.STUDENT,
    });
    this.isCreateModalOpen.set(true);
  }

  closeCreateModal(): void {
    this.isCreateModalOpen.set(false);
  }

  submitCreate(): void {
    if (this.createForm.invalid) {
      this.createForm.markAllAsTouched();
      return;
    }

    this.isSubmitting.set(true);
    this.modalError.set(null);

    const val = this.createForm.value;
    this.adminService
      .createUser({
        fullName: val.fullName!.trim(),
        email: val.email!.trim().toLowerCase(),
        phoneNumber: normalizePhMobile(val.phoneNumber!),
        role: val.role as AccessRole,
        affiliation: val.affiliation as ClinicAffiliation,
      })
      .subscribe({
        next: (res) => {
          this.isSubmitting.set(false);
          this.isCreateModalOpen.set(false);
          this.notice.set(
            res.emailSent === false
              ? {
                  message: `User ${res.user.fullName} was created, but the password email could not be sent. Set a new password with Edit, or ask them to use Forgot password.`,
                  variant: NoticeVariant.WARNING,
                }
              : {
                  message: `User ${res.user.fullName} created. A temporary password was emailed to ${res.user.email}.`,
                  variant: NoticeVariant.SUCCESS,
                },
          );
          this.loadUsers();
        },
        error: (err) => {
          this.isSubmitting.set(false);
          this.modalError.set(getErrorMessage(err, 'Failed to create user'));
        },
      });
  }

  // The stored number in +63 form, or blank when it is not a PH mobile number.
  private currentMobile(user: AdminUser): string {
    const number = normalizePhMobile(user.phoneNumber ?? '');
    return PH_MOBILE_E164_REGEX.test(number) ? number : '';
  }

  openEditModal(user: AdminUser): void {
    this.showPassword.set(false);
    this.editingUser.set(user);
    this.modalError.set(null);
    this.editForm.reset({
      fullName: user.fullName,
      email: user.email,
      phoneNumber: this.currentMobile(user),
      password: '',
      role: user.role as AccessRole,
      affiliation: user.affiliation as ClinicAffiliation,
      isActive: user.isActive,
    });
    if (user.id === this.currentUserId()) {
      this.editForm.controls.role.disable();
    } else {
      this.editForm.controls.role.enable();
    }
    if (this.cannotDeactivate(user)) {
      this.editForm.controls.isActive.disable();
    } else {
      this.editForm.controls.isActive.enable();
    }
    this.isEditModalOpen.set(true);
  }

  hasActiveBookings(user: AdminUser): boolean {
    return (user.activeBookingCount ?? 0) > 0;
  }

  cannotDeactivate(user: AdminUser): boolean {
    return (
      user.id === this.currentUserId() ||
      (user.isActive && this.hasActiveBookings(user))
    );
  }

  deactivationTitle(user: AdminUser): string {
    if (user.id === this.currentUserId()) {
      return 'You cannot deactivate your own account';
    }
    if (user.isActive && this.hasActiveBookings(user)) {
      return `Cannot suspend: user has ${user.activeBookingCount} active booking(s) or queue visit(s)`;
    }
    return user.isActive ? 'Deactivate user' : 'Activate user';
  }

  closeEditModal(): void {
    this.isEditModalOpen.set(false);
    this.editingUser.set(null);
  }

  submitEdit(): void {
    const user = this.editingUser();
    if (!user || this.editForm.invalid) {
      this.editForm.markAllAsTouched();
      return;
    }

    this.isSubmitting.set(true);
    this.modalError.set(null);

    const val = this.editForm.getRawValue();
    if (user.id === this.currentUserId() && val.role !== AccessRole.ADMIN) {
      this.modalError.set('Cannot remove admin role from your own account.');
      this.isSubmitting.set(false);
      return;
    }

    const dto: Record<string, unknown> = {
      fullName: val.fullName!,
      email: val.email!,
      role: val.role as AccessRole,
      affiliation: val.affiliation as ClinicAffiliation,
      isActive: val.isActive!,
    };

    const trimmedPhone = (val.phoneNumber ?? '').trim();
    // An unchanged or cleared number is left out, which keeps the current one.
    if (trimmedPhone && normalizePhMobile(trimmedPhone) !== this.currentMobile(user)) {
      dto['phoneNumber'] = normalizePhMobile(trimmedPhone);
    }

    if (val.password && val.password.trim().length >= 6) {
      dto['password'] = val.password.trim();
    }

    this.adminService.updateUser(user.id, dto).subscribe({
      next: (res) => {
        this.isSubmitting.set(false);
        this.isEditModalOpen.set(false);
        this.notice.set(
          res.emailSent === false
            ? {
                message: `User ${res.user.fullName} was updated, but the password email could not be sent. Share the new password yourself.`,
                variant: NoticeVariant.WARNING,
              }
            : {
                message: res.emailSent
                  ? `User ${res.user.fullName} updated. The new password was emailed to ${res.user.email}.`
                  : `User ${res.user.fullName} updated successfully.`,
                variant: NoticeVariant.SUCCESS,
              },
        );
        this.loadUsers();
      },
      error: (err) => {
        this.isSubmitting.set(false);
        this.modalError.set(getErrorMessage(err, 'Failed to update user'));
      },
    });
  }

  toggleActive(user: AdminUser): void {
    if (user.id === this.currentUserId()) {
      this.notice.set({
        message: 'You cannot deactivate your own active session.',
        variant: NoticeVariant.WARNING,
      });
      return;
    }

    if (user.isActive && this.hasActiveBookings(user)) {
      this.notice.set({
        message: `Cannot suspend ${user.fullName} while they have ${user.activeBookingCount} active booking(s) or queue visit(s).`,
        variant: NoticeVariant.WARNING,
      });
      return;
    }

    const newStatus = !user.isActive;
    const actionWord = newStatus ? 'activate' : 'deactivate';

    this.confirmService.confirmWarning({
      header: newStatus ? 'Reactivate Account' : 'Suspend Account',
      message: newStatus
        ? `Restore sign-in access for ${user.fullName} (${user.email})?`
        : `Suspend access for ${user.fullName} (${user.email})? They cannot sign in until you reactivate the account.`,
      icon: newStatus ? 'pi pi-check-circle' : 'pi pi-ban',
      acceptLabel: newStatus ? 'Yes, reactivate' : 'Yes, suspend',
      accept: () => {
        this.adminService
          .updateUser(user.id, { isActive: newStatus })
          .subscribe({
            next: () => {
              this.notice.set({
                message: `Account for ${user.fullName} is now ${newStatus ? 'active' : 'inactive'}.`,
                variant: NoticeVariant.SUCCESS,
              });
              this.loadUsers();
            },
            error: (err) => {
              this.notice.set({
                message: getErrorMessage(err, `Failed to ${actionWord} user`),
                variant: NoticeVariant.ERROR,
              });
            },
          });
      },
    });
  }

  confirmDeactivate(user: AdminUser): void {
    if (user.id === this.currentUserId()) {
      this.notice.set({
        message: 'You cannot deactivate your own administrative account.',
        variant: NoticeVariant.WARNING,
      });
      return;
    }

    this.confirmService.confirmDestructive({
      header: 'Deactivate User Account',
      message: `Are you sure you want to deactivate ${user.fullName}? They will be immediately blocked from signing in.`,
      icon: 'pi pi-user-minus',
      acceptLabel: 'Deactivate Account',
      accept: () => {
        this.adminService.deleteUser(user.id).subscribe({
          next: () => {
            this.notice.set({
              message: `User ${user.fullName} deactivated successfully.`,
              variant: NoticeVariant.SUCCESS,
            });
            this.loadUsers();
          },
          error: (err) => {
            this.notice.set({
              message: getErrorMessage(err, 'Failed to deactivate user'),
              variant: NoticeVariant.ERROR,
            });
          },
        });
      },
    });
  }

  roleSeverity(role: string): TagSeverity {
    switch (role.toUpperCase()) {
      case 'ADMIN':
        return 'danger';
      case 'STAFF':
        return 'info';
      case 'PATIENT':
      default:
        return 'success';
    }
  }

  formatDate(dateStr?: string): string {
    if (!dateStr) return '—';
    const d = new Date(dateStr);
    return d.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  }
}
