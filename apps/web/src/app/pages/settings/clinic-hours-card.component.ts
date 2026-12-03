import { Component, DestroyRef, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Button } from 'primeng/button';
import { Dialog } from 'primeng/dialog';
import { Message } from 'primeng/message';
import { ClinicHours, ClinicHoursPreview } from '@core/models';
import { MaintenanceService } from '@core/services';
import { getErrorMessage, toDateParam } from '@core/utils';

const MIN_SLOT_MINUTES = 5;
const MAX_SLOT_MINUTES = 90;
const SLOT_PRESETS: readonly number[] = [30, 45, 60];

const toMinutes = (time: string): number => {
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
};

// Slots can only be rebuilt from tomorrow, so today's visits are never removed.
function tomorrow(): string {
  const date = new Date();
  date.setDate(date.getDate() + 1);
  return toDateParam(date);
}

@Component({
  selector: 'app-clinic-hours-card',
  standalone: true,
  imports: [DatePipe, ReactiveFormsModule, Button, Dialog, Message],
  templateUrl: './clinic-hours-card.component.html',
  styleUrls: ['./settings.component.scss', './clinic-hours-card.component.scss'],
})
export class ClinicHoursCardComponent {
  private readonly fb = inject(FormBuilder);
  private readonly destroyRef = inject(DestroyRef);
  private readonly systemService = inject(MaintenanceService);

  readonly presets = SLOT_PRESETS;
  readonly isLengthMenuOpen = signal<boolean>(false);
  // Set while the confirmation pop-up is open.
  readonly preview = signal<ClinicHoursPreview | null>(null);
  readonly minDate = tomorrow();
  readonly isLoading = signal<boolean>(false);
  readonly isOpen = signal<boolean>(false);
  readonly isSaving = signal<boolean>(false);
  readonly error = signal<string | null>(null);
  readonly success = signal<string | null>(null);

  private readonly savedHours = signal<ClinicHours | null>(null);

  readonly form = this.fb.nonNullable.group({
    openingTime: ['', Validators.required],
    closingTime: ['', Validators.required],
    hasLunch: [true],
    lunchStart: [''],
    lunchEnd: [''],
    slotDurationMinutes: [30, Validators.required],
    regenerateFrom: [tomorrow(), Validators.required],
    bookingAction: this.fb.nonNullable.control<'KEEP' | 'CANCEL'>('KEEP'),
  });

  // Hours are fetched only when the admin opens the editor.
  load(): void {
    this.isLoading.set(true);
    this.error.set(null);
    this.systemService
      .getClinicHours()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (hours) => {
          this.isLoading.set(false);
          this.isOpen.set(true);
          this.fill(hours);
        },
        error: (err: HttpErrorResponse) => {
          this.isLoading.set(false);
          this.error.set(getErrorMessage(err, 'Could not load clinic hours.'));
        },
      });
  }

  // Leaves the editor; unsaved edits are dropped, as reopening reloads them.
  close(): void {
    this.isOpen.set(false);
    this.isLengthMenuOpen.set(false);
    this.error.set(null);
    this.success.set(null);
  }

  // Saving rebuilds slots, so it is only offered when the hours differ from
  // what is already set.
  hasChanges(): boolean {
    const saved = this.savedHours();
    if (!saved) return false;
    const value = this.form.getRawValue();
    return (
      value.openingTime !== saved.openingTime ||
      value.closingTime !== saved.closingTime ||
      Number(value.slotDurationMinutes) !== saved.slotDurationMinutes ||
      (value.hasLunch ? value.lunchStart : null) !== (saved.lunchStart || null) ||
      (value.hasLunch ? value.lunchEnd : null) !== (saved.lunchEnd || null)
    );
  }

  // Checks the same rules as the server, then shows what would be affected.
  onSave(): void {
    if (!this.hasChanges()) return;
    this.error.set(null);
    this.success.set(null);
    const problem = this.validate();
    if (problem) {
      this.error.set(problem);
      return;
    }

    const date = this.form.getRawValue().regenerateFrom;
    this.isSaving.set(true);
    this.systemService
      .previewClinicHours(date)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (preview) => {
          this.isSaving.set(false);
          this.form.controls.bookingAction.setValue('KEEP');
          this.preview.set(preview);
        },
        error: (err: HttpErrorResponse) => {
          this.isSaving.set(false);
          this.error.set(
            getErrorMessage(err, 'Could not check the affected bookings.'),
          );
        },
      });
  }

  private validate(): string | null {
    const value = this.form.getRawValue();
    if (this.form.invalid) return 'Fill in all the fields.';
    const lengthProblem = this.lengthError();
    if (lengthProblem) return lengthProblem;
    if (value.regenerateFrom < this.minDate) {
      return 'Choose a start date from tomorrow onward.';
    }
    const opening = toMinutes(value.openingTime);
    const closing = toMinutes(value.closingTime);
    if (closing - opening < Number(value.slotDurationMinutes)) {
      return 'Closing time must be at least one slot after opening time.';
    }
    if (!value.hasLunch) return null;
    if (!value.lunchStart || !value.lunchEnd) {
      return 'Fill in the lunch break or turn it off.';
    }
    const start = toMinutes(value.lunchStart);
    const end = toMinutes(value.lunchEnd);
    return end <= start || start <= opening || end >= closing
      ? 'The lunch break must be inside the opening hours.'
      : null;
  }

  // Digits only; the typed text is what the control already holds.
  onLengthInput(event: Event): void {
    const input = event.target as HTMLInputElement;
    const digits = input.value.replace(/\D/g, '');
    input.value = digits;
    this.form.controls.slotDurationMinutes.setValue(digits as unknown as number);
  }

  pickLength(minutes: number): void {
    this.form.controls.slotDurationMinutes.setValue(minutes);
    this.isLengthMenuOpen.set(false);
  }

  // Closes the list once focus leaves both the box and the list.
  onLengthFocusOut(event: FocusEvent): void {
    const box = event.currentTarget as HTMLElement;
    if (!box.contains(event.relatedTarget as Node | null)) {
      this.isLengthMenuOpen.set(false);
    }
  }

  // Shown under the box while the admin types.
  lengthError(): string | null {
    const length = Number(this.form.controls.slotDurationMinutes.value);
    if (length > MAX_SLOT_MINUTES) {
      return `Appointment length cannot be more than ${MAX_SLOT_MINUTES} minutes.`;
    }
    return !Number.isInteger(length) || length < MIN_SLOT_MINUTES
      ? `Enter a whole number of at least ${MIN_SLOT_MINUTES} minutes.`
      : null;
  }

  onConfirm(): void {
    this.preview.set(null);
    this.save();
  }

  // Bookings that would be kept but no longer fit the entered hours.
  outsideBookings(preview: ClinicHoursPreview): ClinicHoursPreview['bookings'] {
    return preview.bookings.filter((booking) =>
      this.isOutsideHours(booking.startTime, booking.endTime),
    );
  }

  private isOutsideHours(startTime: string, endTime: string): boolean {
    const value = this.form.getRawValue();
    const start = toMinutes(startTime);
    const end = toMinutes(endTime);
    if (
      start < toMinutes(value.openingTime) ||
      end > toMinutes(value.closingTime)
    ) {
      return true;
    }
    return (
      value.hasLunch &&
      start < toMinutes(value.lunchEnd) &&
      end > toMinutes(value.lunchStart)
    );
  }

  private save(): void {
    const { hasLunch, lunchStart, lunchEnd, slotDurationMinutes, ...rest } =
      this.form.getRawValue();
    this.isSaving.set(true);
    this.systemService
      .updateClinicHours({
        ...rest,
        slotDurationMinutes: Number(slotDurationMinutes),
        lunchStart: hasLunch ? lunchStart : null,
        lunchEnd: hasLunch ? lunchEnd : null,
      })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (res) => {
          this.isSaving.set(false);
          this.fill(res.clinicHours);
          this.success.set(
            `${res.message} ${res.slotsGenerated} slot(s) created, ${res.keptAppointments} booking(s) kept, ${res.cancelledAppointments} cancelled.`,
          );
        },
        error: (err: HttpErrorResponse) => {
          this.isSaving.set(false);
          this.error.set(getErrorMessage(err, 'Could not save clinic hours.'));
        },
      });
  }

  private fill(hours: ClinicHours): void {
    this.savedHours.set(hours);
    this.form.patchValue({
      openingTime: hours.openingTime,
      closingTime: hours.closingTime,
      hasLunch: Boolean(hours.lunchStart && hours.lunchEnd),
      lunchStart: hours.lunchStart ?? '12:00',
      lunchEnd: hours.lunchEnd ?? '13:00',
      slotDurationMinutes: hours.slotDurationMinutes,
    });
  }
}
