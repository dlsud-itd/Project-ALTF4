import {
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  untracked,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  AbstractControl,
  FormBuilder,
  ReactiveFormsModule,
  ValidationErrors,
  ValidatorFn,
  Validators,
} from '@angular/forms';
import { Button } from 'primeng/button';
import { Dialog } from 'primeng/dialog';
import { DatePicker } from 'primeng/datepicker';
import { InputText } from 'primeng/inputtext';
import { Message } from 'primeng/message';
import { ToggleSwitch } from 'primeng/toggleswitch';
import { ClinicHours, ClinicSlot, SlotFormValue } from '@core/models';
import {
  ALLOWED_SLOT_CAPACITIES,
  DEFAULT_SLOT_CAPACITY,
} from '@core/config/clinic.constants';
import {
  DEFAULT_CLINIC_HOURS,
  describeClinicHours,
  getHolidayDates,
  getHolidayName,
  getSlotTimeError,
  latestScheduleDate,
  parseDateParam,
  suggestSlotEnd,
  toDateParam,
  toTimeParam,
} from '@core/utils';

const TIME_ORDER_ERROR = 'timeOrder';
const PAST_DATE_ERROR = 'pastDate';
const PAST_TIME_ERROR = 'pastTime';
const SLOT_TIMES_ERROR = 'slotTimes';
const ALLOWED_CAPACITY_ERROR = 'allowedCapacity';

const isAllowedSlotCapacity = (value: unknown): value is number =>
  typeof value === 'number' &&
  (ALLOWED_SLOT_CAPACITIES as readonly number[]).includes(value);

const allowedCapacityValidator: ValidatorFn = (
  control: AbstractControl,
): ValidationErrors | null => {
  const value = control.value;
  if (value === null || value === undefined) {
    return null;
  }
  return isAllowedSlotCapacity(value) ? null : { [ALLOWED_CAPACITY_ERROR]: true };
};

// Start of the current day in local time.
const startOfToday = (): Date => {
  const now: Date = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
};

const notInPast: ValidatorFn = (
  control: AbstractControl,
): ValidationErrors | null => {
  const date: Date | null = control.value;
  return date && date < startOfToday() ? { [PAST_DATE_ERROR]: true } : null;
};

type TextFieldName = 'clinicDate' | 'startTime' | 'endTime' | 'capacity';

// HH:mm strings compare correctly as text, so no Date parsing is needed.
const endAfterStart: ValidatorFn = (
  group: AbstractControl,
): ValidationErrors | null => {
  const start: string = group.get('startTime')?.value ?? '';
  const end: string = group.get('endTime')?.value ?? '';
  return start && end && end <= start ? { [TIME_ORDER_ERROR]: true } : null;
};

// Dialog form for adding a clinic slot or editing an existing one.
@Component({
  selector: 'app-slot-form',
  standalone: true,
  imports: [
    ReactiveFormsModule,
    Button,
    DatePicker,
    Dialog,
    InputText,
    Message,
    ToggleSwitch,
  ],
  templateUrl: './slot-form.component.html',
  styleUrl: './slot-form.component.scss',
})
export class SlotFormComponent {
  private readonly fb: FormBuilder = inject(FormBuilder);

  readonly isVisible = input<boolean>(false);
  // Null means a new slot; a slot means edit mode.
  readonly slot = input<ClinicSlot | null>(null);
  // Pre-fills the date of a new slot, as YYYY-MM-DD.
  readonly defaultDate = input<string | null>(null);
  readonly isSaving = input<boolean>(false);
  // The admin's opening hours and slot length, which new times must follow.
  readonly clinicHours = input<ClinicHours>(DEFAULT_CLINIC_HOURS);
  readonly hoursHint = computed(
    (): string =>
      `Each slot is ${this.clinicHours().slotDurationMinutes} minutes, ${describeClinicHours(this.clinicHours())}.`,
  );
  // Validation or conflict message returned by the API on save.
  readonly errorMessage = input<string | null>(null);

  readonly save = output<SlotFormValue>();
  readonly cancel = output<void>();

  // Earliest date the date picker allows. Must stay a stable object: a new
  // Date on every change detection makes the calendar re-render mid-click.
  readonly minDate: Date = startOfToday();
  readonly maxDate: Date = latestScheduleDate();
  readonly holidayDates: Date[] = getHolidayDates();

  readonly isEditing = computed((): boolean => this.slot() !== null);
  readonly bookedCount = computed((): number => {
    const slot: ClinicSlot | null = this.slot();
    return slot ? slot.capacity - slot.remainingCapacity : 0;
  });
  readonly minCapacity = computed((): number => Math.max(1, this.bookedCount()));
  // Date and time are locked once patients hold seats in the slot.
  readonly isScheduleLocked = computed((): boolean => this.bookedCount() > 0);

  // Stops adding or moving a slot onto a holiday. A slot already on one can
  // still be edited, as long as its date stays the same.
  private readonly notHoliday: ValidatorFn = (
    group: AbstractControl,
  ): ValidationErrors | null => {
    const date: Date | null = group.get('clinicDate')?.value ?? null;
    if (!date) {
      return null;
    }
    const picked: string = toDateParam(date);
    return picked !== this.slot()?.clinicDate && getHolidayName(picked)
      ? { holiday: true }
      : null;
  };

  // A new slot cannot start earlier today; existing slots are not re-checked.
  private readonly startNotPassed: ValidatorFn = (
    group: AbstractControl,
  ): ValidationErrors | null => {
    const date: Date | null = group.get('clinicDate')?.value ?? null;
    const start: string = group.get('startTime')?.value ?? '';
    const now: Date = new Date();
    const isToday: boolean = !!date && toDateParam(date) === toDateParam(now);
    return !this.isEditing() && isToday && start && start < toTimeParam(now)
      ? { [PAST_TIME_ERROR]: true }
      : null;
  };

  // Times must match the clinic hours. An existing slot keeps its old times.
  private readonly fitsClinicHours: ValidatorFn = (
    group: AbstractControl,
  ): ValidationErrors | null => {
    const start: string = group.get('startTime')?.value ?? '';
    const end: string = group.get('endTime')?.value ?? '';
    const slot: ClinicSlot | null = this.slot();
    const date: Date | null = group.get('clinicDate')?.value ?? null;
    const isUnchanged: boolean =
      !!slot &&
      start === slot.startTime &&
      end === slot.endTime &&
      (!date || toDateParam(date) === slot.clinicDate);
    if (!start || !end || end <= start || isUnchanged) {
      return null;
    }
    const problem = getSlotTimeError(start, end, this.clinicHours());
    return problem ? { [SLOT_TIMES_ERROR]: problem } : null;
  };

  readonly form = this.fb.nonNullable.group(
    {
      clinicDate: this.fb.nonNullable.control<Date | null>(null, [
        Validators.required,
        notInPast,
      ]),
      startTime: ['', [Validators.required]],
      endTime: ['', [Validators.required]],
      capacity: this.fb.control<number | null>(DEFAULT_SLOT_CAPACITY, [
        Validators.required,
        allowedCapacityValidator,
      ]),
      isBookable: [true],
    },
    {
      validators: [
        endAfterStart,
        this.fitsClinicHours,
        this.startNotPassed,
        this.notHoliday,
      ],
    },
  );

  constructor() {
    // Reset the form each time the dialog opens or the edited slot changes.
    effect((): void => {
      if (!this.isVisible()) {
        return;
      }
      const slot: ClinicSlot | null = this.slot();
      const date: string | null = slot?.clinicDate ?? this.defaultDate();
      const initialCapacity =
        slot !== null
          ? isAllowedSlotCapacity(slot.capacity)
            ? slot.capacity
            : null
          : DEFAULT_SLOT_CAPACITY;
      untracked((): void => {
        this.form.reset({
          clinicDate: date ? parseDateParam(date) : null,
          startTime: slot?.startTime ?? '',
          endTime: slot?.endTime ?? '',
          capacity: initialCapacity,
          isBookable: slot?.isBookable ?? true,
        });
        this.applyLockState();
      });
    });

    // Re-checks the times once the clinic hours arrive, without a reset.
    effect((): void => {
      this.clinicHours();
      untracked((): void => this.form.updateValueAndValidity());
    });

    // Typing a start time fills in the matching end time.
    this.form.controls.startTime.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe((start: string): void => {
        if (start && this.form.controls.startTime.dirty) {
          this.form.controls.endTime.setValue(
            suggestSlotEnd(start, this.clinicHours()),
          );
        }
      });
  }

  // Shows a field error once the user has touched or changed the control.
  showError(name: TextFieldName): boolean {
    const control: AbstractControl = this.form.controls[name];
    return control.invalid && (control.touched || control.dirty);
  }

  hasPastTimeError(): boolean {
    return (
      this.form.hasError(PAST_TIME_ERROR) &&
      this.form.controls.startTime.touched
    );
  }

  hasPastDateError(): boolean {
    return this.form.controls.clinicDate.hasError(PAST_DATE_ERROR);
  }

  hasTimeOrderError(): boolean {
    const isTimeTouched: boolean =
      this.form.controls.startTime.touched ||
      this.form.controls.endTime.touched;
    return this.form.hasError(TIME_ORDER_ERROR) && isTimeTouched;
  }

  slotTimesError(): string | null {
    const { startTime, endTime } = this.form.controls;
    const isEntered: boolean =
      startTime.touched || endTime.touched || startTime.dirty || endTime.dirty;
    return isEntered ? this.form.getError(SLOT_TIMES_ERROR) : null;
  }

  hasCapacityError(): boolean {
    const control = this.form.controls.capacity;
    const isTouched: boolean = control.touched || control.dirty;
    if (!isTouched) {
      return false;
    }
    return (
      control.invalid ||
      (typeof control.value === 'number' && control.value < this.bookedCount())
    );
  }

  hasCapacityBelowBookedError(): boolean {
    const value = this.form.controls.capacity.value;
    return typeof value === 'number' && value < this.bookedCount();
  }

  onSubmit(): void {
    const { clinicDate, capacity, ...rest } = this.form.getRawValue();
    if (
      this.form.invalid ||
      capacity === null ||
      this.hasCapacityBelowBookedError() ||
      !clinicDate
    ) {
      this.form.markAllAsTouched();
      return;
    }
    this.save.emit({ ...rest, capacity, clinicDate: toDateParam(clinicDate) });
  }

  onCancel(): void {
    this.cancel.emit();
  }

  // The dialog reports visibleChange(false) on Escape or a mask click.
  onVisibleChange(isOpen: boolean): void {
    if (!isOpen) {
      this.onCancel();
    }
  }

  private applyLockState(): void {
    const { clinicDate, startTime, endTime } = this.form.controls;
    for (const control of [clinicDate, startTime, endTime]) {
      if (this.isScheduleLocked()) {
        control.disable({ emitEvent: false });
      } else {
        control.enable({ emitEvent: false });
      }
    }
  }
}
