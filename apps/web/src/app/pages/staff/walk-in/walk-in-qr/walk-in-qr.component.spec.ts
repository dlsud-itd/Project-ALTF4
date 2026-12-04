import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { QueueService } from '@core/services';
import { buildQrPoster } from './qr-poster';
import { WalkInQrComponent } from './walk-in-qr.component';

describe('WalkInQrComponent', () => {
  let component: WalkInQrComponent;
  let fixture: ComponentFixture<WalkInQrComponent>;
  let queueService: jasmine.SpyObj<QueueService>;

  beforeEach(async () => {
    queueService = jasmine.createSpyObj('QueueService', ['getWalkInQr']);
    queueService.getWalkInQr.and.returnValue(
      of({ code: 'abc123', clinic_date: '2026-11-06' }),
    );
    await TestBed.configureTestingModule({
      imports: [WalkInQrComponent],
      providers: [{ provide: QueueService, useValue: queueService }],
    }).compileComponents();
    fixture = TestBed.createComponent(WalkInQrComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  const element = (): HTMLElement => fixture.nativeElement;

  it('shows no code until staff generate one', () => {
    expect(element().querySelector('img')).toBeNull();
    expect(element().textContent).toContain('Generate QR code');
    expect(queueService.getWalkInQr).not.toHaveBeenCalled();
  });

  it("draws today's code with a link to the patient form", async () => {
    await component.draw('abc123', '2026-11-06');
    fixture.detectChanges();

    expect(component.qr()?.link).toBe(`${window.location.origin}/walk-in/abc123`);
    expect(element().querySelector('img')?.src).toContain('data:image/png');
    expect(element().textContent).toContain('Friday, November 6, 2026');
    expect(element().textContent).toContain('Print / Save as PDF');
  });

  it('lets staff collapse and show the code again', async () => {
    await component.draw('abc123', '2026-11-06');
    component.isCollapsed.set(true);
    fixture.detectChanges();
    expect(element().querySelector('img')).toBeNull();
    expect(element().textContent).toContain('Show QR code');

    component.isCollapsed.set(false);
    fixture.detectChanges();
    expect(element().querySelector('img')).not.toBeNull();
  });

  it('takes the code down after midnight in Manila', async () => {
    await component.draw('abc123', '2026-11-06');

    component.discardOldCode(new Date('2026-11-06T15:00:00.000Z'));
    expect(component.qr()).not.toBeNull();

    component.discardOldCode(new Date('2026-11-06T16:30:00.000Z'));
    expect(component.qr()).toBeNull();
  });

  it('reports a failed request', () => {
    queueService.getWalkInQr.and.returnValue(throwError(() => new Error('offline')));
    component.generate();

    expect(component.error()).toBeTruthy();
    expect(component.isGenerating()).toBeFalse();
  });

  it('tells staff when the print window is blocked', async () => {
    await component.draw('abc123', '2026-11-06');
    spyOn(window, 'open').and.returnValue(null);
    component.print();

    expect(component.error()).toContain('pop-ups');
  });

  it('builds a printable poster', () => {
    const doc = document.implementation.createHTMLDocument('');
    const target = { document: doc, focus: () => undefined, print: () => undefined };
    buildQrPoster(target as unknown as Window, {
      dateLabel: 'Friday, November 6, 2026',
      link: 'https://example.test/walk-in/abc123',
      image: 'data:image/png;base64,',
    });

    expect(doc.title).toContain('November 6');
    expect(doc.body.textContent).toContain('Walk-in Check-in');
    expect(doc.body.querySelector('img')).not.toBeNull();
  });
});
