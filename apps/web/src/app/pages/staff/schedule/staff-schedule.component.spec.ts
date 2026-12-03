import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { ConfirmationService } from 'primeng/api';
import { ClinicSlot, SlotFormValue } from '@core/models';
import { StaffScheduleComponent } from './staff-schedule.component';

const SLOTS_URL_PATTERN = /\/slots\?from=\d{4}-\d{2}-\d{2}&to=\d{4}-\d{2}-\d{2}$/;

const buildSlot = (overrides: Partial<ClinicSlot> = {}): ClinicSlot => ({
  id: 1,
  clinicDate: '2026-11-12',
  startTime: '10:15',
  endTime: '10:45',
  capacity: 3,
  remainingCapacity: 2,
  isBookable: true,
  isExpired: false,
  ...overrides,
});

describe('StaffScheduleComponent', () => {
  let fixture: ComponentFixture<StaffScheduleComponent>;
  let component: StaffScheduleComponent;
  let http: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [StaffScheduleComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideNoopAnimations(),
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(StaffScheduleComponent);
    component = fixture.componentInstance;
    http = TestBed.inject(HttpTestingController);
    // These tests cover the lists; the calendar default has its own test.
    component.view.set('day');
    fixture.detectChanges();
  });

  const flushSlots = (slots: ClinicSlot[]): void => {
    http.expectOne((req) => SLOTS_URL_PATTERN.test(req.urlWithParams)).flush({
      slots,
    });
    fixture.detectChanges();
  };

  it('opens on the calendar and loads its month', () => {
    flushSlots([]);
    const opened = TestBed.createComponent(StaffScheduleComponent);
    opened.detectChanges();

    expect(opened.componentInstance.view()).toBe('calendar');
    const requests = http.match((r) => SLOTS_URL_PATTERN.test(r.urlWithParams));
    expect(requests.length).toBe(2);
    requests.forEach((request) => request.flush({ slots: [] }));
  });

  it('shows a loading skeleton while slots load', () => {
    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('app-loading-skeleton')).toBeTruthy();
    flushSlots([]);
  });

  it('renders a row with capacity, remaining and status per slot', () => {
    // Slot rows are listed directly in By slot; By day starts collapsed.
    component.setView('slot');
    flushSlots([
      buildSlot(),
      buildSlot({ id: 2, remainingCapacity: 0, isBookable: false }),
      buildSlot({ id: 3, isBookable: false, isOpen: false }),
    ]);
    const element = fixture.nativeElement as HTMLElement;
    const rows = element.querySelectorAll('tbody tr');

    expect(rows.length).toBe(3);
    expect(rows[0].textContent).toContain('10:15 AM - 10:45 AM');
    expect(rows[0].textContent).toContain('Open');
    expect(rows[1].textContent).toContain('Full');
    expect(rows[2].textContent).toContain('Closed');
  });

  it('sorts slots by date and filters expired rows without allowing actions', () => {
    component.setView('slot');
    flushSlots([
      buildSlot({ id: 2, clinicDate: '2026-11-22', startTime: '09:00' }),
      buildSlot({
        id: 3,
        clinicDate: '2026-11-21',
        isBookable: false,
        isExpired: true,
      }),
      buildSlot({ id: 1, clinicDate: '2026-11-21', startTime: '08:00' }),
    ]);

    expect(component.filteredSlots().map((slot) => slot.id)).toEqual([1, 3, 2]);
    component.setStatusFilter('expired');
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    expect(component.filteredSlots().map((slot) => slot.id)).toEqual([3]);
    expect(element.querySelector('tbody')?.textContent).toContain('Expired');
    expect(element.querySelector('tbody .pi-pencil')).toBeNull();
  });

  it('opens the form in add mode and in edit mode for a row', () => {
    flushSlots([buildSlot()]);

    component.onAddSlot();
    expect(component.isFormOpen()).toBeTrue();
    expect(component.editingSlot()).toBeNull();

    component.onFormCancel();
    expect(component.isFormOpen()).toBeFalse();

    component.onEditSlot(component.slots()[0]);
    expect(component.isFormOpen()).toBeTrue();
    expect(component.editingSlot()?.id).toBe(1);
  });

  const formValue: SlotFormValue = {
    clinicDate: '2099-01-01',
    startTime: '09:00',
    endTime: '09:30',
    capacity: 2,
    isBookable: true,
  };

  it('creates a slot, closes the form and reloads the list', () => {
    flushSlots([]);
    component.onAddSlot();

    component.onFormSave(formValue);
    const req = http.expectOne((r) => r.url.endsWith('/slots'));
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual(formValue);
    req.flush({ message: 'Slot created successfully', id: 5 });

    expect(component.isFormOpen()).toBeFalse();
    flushSlots([buildSlot({ id: 5 })]);
    expect(component.slots().length).toBe(1);
  });

  it('updates the edited slot with PATCH', () => {
    flushSlots([buildSlot()]);
    component.onEditSlot(component.slots()[0]);

    component.onFormSave(formValue);
    const req = http.expectOne((r) => r.url.endsWith('/slots/1'));
    expect(req.request.method).toBe('PATCH');
    req.flush({ message: 'Slot updated successfully' });

    flushSlots([buildSlot()]);
    expect(component.isFormOpen()).toBeFalse();
  });

  it('keeps the form open and shows the API conflict message', () => {
    flushSlots([buildSlot()]);
    component.onEditSlot(component.slots()[0]);

    component.onFormSave(formValue);
    http
      .expectOne((r) => r.url.endsWith('/slots/1'))
      .flush(
        { message: 'Capacity cannot be lower than booked appointments' },
        { status: 409, statusText: 'Conflict' },
      );

    expect(component.isFormOpen()).toBeTrue();
    expect(component.isSaving()).toBeFalse();
    expect(component.saveError()).toBe(
      'Capacity cannot be lower than booked appointments',
    );
  });

  it('deletes a slot and reloads the list', () => {
    flushSlots([buildSlot()]);

    component.onConfirmDelete(component.slots()[0]);
    const req = http.expectOne((r) => r.url.endsWith('/slots/1'));
    expect(req.request.method).toBe('DELETE');
    req.flush({ message: 'Slot deleted successfully' });

    flushSlots([]);
    expect(component.slots().length).toBe(0);
    expect(component.deleteError()).toBeNull();
  });

  it('shows the API message when the slot has active bookings', () => {
    flushSlots([buildSlot()]);

    component.onConfirmDelete(component.slots()[0]);
    http.expectOne((r) => r.url.endsWith('/slots/1')).flush(
      { message: 'Slot has active appointments. Set isBookable to false instead' },
      { status: 409, statusText: 'Conflict' },
    );
    fixture.detectChanges();

    expect(component.deleteError()).toContain('active appointments');
    expect(component.slots().length).toBe(1);
  });

  it('asks for confirmation before deleting', () => {
    flushSlots([buildSlot()]);
    const confirmation = fixture.debugElement.injector.get(ConfirmationService);
    const spy = spyOn(confirmation, 'confirm');

    component.onDeleteSlot(component.slots()[0]);

    expect(spy).toHaveBeenCalledWith(
      jasmine.objectContaining({
        message: jasmine.stringMatching(/10:15 AM/),
      }),
    );
  });

  it('asks for confirmation before blocking any slot, including unbooked slots', () => {
    const emptySlot = buildSlot({ id: 2, capacity: 2, remainingCapacity: 2 });
    const bookedSlot = buildSlot({ id: 3, capacity: 3, remainingCapacity: 1 });
    flushSlots([emptySlot, bookedSlot]);
    const confirmation = fixture.debugElement.injector.get(ConfirmationService);
    const spy = spyOn(confirmation, 'confirm');

    component.onRequestSlotBlock(emptySlot);
    flushSlots([emptySlot, bookedSlot]);
    expect(spy).toHaveBeenCalledWith(
      jasmine.objectContaining({
        header: 'Block slot',
        acceptButtonProps: jasmine.objectContaining({ severity: 'danger' }),
      }),
    );

    component.onRequestSlotBlock(bookedSlot);
    flushSlots([emptySlot, bookedSlot]);
    expect(spy).toHaveBeenCalledWith(
      jasmine.objectContaining({
        header: 'Block slot',
        message: jasmine.stringMatching(/cancelled.*schedule an appointment on another time or day/i),
      }),
    );
  });

  // DATA: the cached row said nothing was booked, but a patient booked since
  // the page loaded. The warning must come from the fresh read, not the cache.
  it('re-reads the slot so a booking made since load still triggers the warning', () => {
    const staleSlot = buildSlot({ id: 5, capacity: 1, remainingCapacity: 1 });
    flushSlots([staleSlot]);
    const confirmation = fixture.debugElement.injector.get(ConfirmationService);
    const spy = spyOn(confirmation, 'confirm');

    component.onRequestSlotBlock(staleSlot);
    flushSlots([buildSlot({ id: 5, capacity: 1, remainingCapacity: 0 })]);

    expect(spy).toHaveBeenCalledWith(
      jasmine.objectContaining({
        header: 'Block slot',
        message: jasmine.stringMatching(/1 active appointment\(s\) will be cancelled/i),
      }),
    );
  });

  it('does not confirm when the re-read fails', () => {
    const staleSlot = buildSlot({ id: 5 });
    flushSlots([staleSlot]);
    const confirmation = fixture.debugElement.injector.get(ConfirmationService);
    const spy = spyOn(confirmation, 'confirm');

    component.onRequestSlotBlock(staleSlot);
    http
      .expectOne((req) => SLOTS_URL_PATTERN.test(req.urlWithParams))
      .flush({ message: 'Unable to verify the slot' }, { status: 500, statusText: 'Error' });

    expect(spy).not.toHaveBeenCalled();
    expect(component.deleteError()).toContain('Unable to verify the slot');
  });

  it('asks for confirmation before blocking a clinic day from the day form', () => {
    const daySlot = buildSlot({ clinicDate: '2099-05-01', capacity: 3, remainingCapacity: 2 });
    flushSlots([daySlot]);
    const confirmation = fixture.debugElement.injector.get(ConfirmationService);
    const spy = spyOn(confirmation, 'confirm');

    component.onDayFormSave({ clinicDate: '2099-05-01', isBlocked: true });
    flushSlots([daySlot]);

    expect(spy).toHaveBeenCalledWith(
      jasmine.objectContaining({
        header: 'Block day',
        acceptButtonProps: jasmine.objectContaining({ severity: 'danger' }),
        message: jasmine.stringMatching(/cancelled.*schedule an appointment on another time or day/i),
      }),
    );
    http.expectNone((r) => r.url.endsWith('/slots/block-day'));
  });

  it('shows the empty state when there are no slots', () => {
    flushSlots([]);
    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('app-empty-state')).toBeTruthy();
  });

  it('shows the error state and reloads on retry', () => {
    http
      .expectOne((req) => SLOTS_URL_PATTERN.test(req.urlWithParams))
      .flush({ message: 'Boom' }, { status: 500, statusText: 'Error' });
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('app-error-state')).toBeTruthy();

    component.loadSlots();
    flushSlots([buildSlot()]);
    expect(element.querySelector('app-error-state')).toBeNull();
    expect(element.querySelectorAll('tbody tr').length).toBe(1);
  });

  it('adds a whole day from By day after picking the date', () => {
    flushSlots([]);
    const confirmation = fixture.debugElement.injector.get(ConfirmationService);
    const spy = spyOn(confirmation, 'confirm');

    component.onOpenAddDay();
    component.addDayDate.set(new Date(2099, 4, 4));
    component.onContinueAddDay();
    http.expectOne((r) => r.url.endsWith('/system/status')).flush({
      maintenanceMode: false,
      clinicHours: {
        slotDurationMinutes: 60,
        openingTime: '08:00',
        closingTime: '17:00',
        lunchStart: '12:00',
        lunchEnd: '13:00',
      },
    });

    expect(component.isAddDayOpen()).toBeFalse();
    expect(spy).toHaveBeenCalledWith(
      jasmine.objectContaining({
        header: 'Add day',
        message: jasmine.stringMatching(/8 slots.*60 minutes/),
      }),
    );
  });
});
