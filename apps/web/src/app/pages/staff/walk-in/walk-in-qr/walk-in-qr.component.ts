import { Component, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Button } from 'primeng/button';
import * as QRCode from 'qrcode';
import { QueueService } from '@core/services';
import { getErrorMessage } from '@core/utils';
import { buildQrPoster } from './qr-poster';

type DailyQr = {
  date: string;
  dateLabel: string;
  link: string;
  image: string;
};

const manilaDate = (now: Date): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' }).format(now);

// Staff section that shows today's walk-in QR code for patients to scan.
@Component({
  selector: 'app-walk-in-qr',
  standalone: true,
  imports: [Button],
  templateUrl: './walk-in-qr.component.html',
  styleUrl: './walk-in-qr.component.scss',
})
export class WalkInQrComponent implements OnInit {
  private readonly queueService = inject(QueueService);
  private readonly destroyRef = inject(DestroyRef);

  readonly qr = signal<DailyQr | null>(null);
  readonly isGenerating = signal(false);
  readonly isCollapsed = signal(false);
  readonly error = signal<string | null>(null);

  ngOnInit(): void {
    const timer = setInterval(() => this.discardOldCode(), 60_000);
    this.destroyRef.onDestroy(() => clearInterval(timer));
  }

  generate(): void {
    this.isGenerating.set(true);
    this.error.set(null);
    this.queueService
      .getWalkInQr()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ code, clinic_date }) => void this.draw(code, clinic_date),
        error: (err) => {
          this.isGenerating.set(false);
          this.error.set(getErrorMessage(err, 'Could not generate the QR code.'));
        },
      });
  }

  // Opens a one-page poster and the print dialog, where "Save as PDF" is offered.
  print(): void {
    const qr = this.qr();
    if (!qr) return;
    const popup = window.open('', '_blank', 'width=800,height=900');
    if (!popup) {
      this.error.set('Allow pop-ups for this site to print the QR code.');
      return;
    }
    this.error.set(null);
    buildQrPoster(popup, qr);
  }

  async draw(code: string, date: string): Promise<void> {
    const link = `${window.location.origin}/walk-in/${code}`;
    try {
      const image = await QRCode.toDataURL(link, { width: 640, margin: 2 });
      const dateLabel = new Date(`${date}T00:00:00`).toLocaleDateString('en-US', {
        weekday: 'long',
        month: 'long',
        day: 'numeric',
        year: 'numeric',
      });
      this.qr.set({ date, dateLabel, link, image });
      this.isCollapsed.set(false);
    } catch {
      this.error.set('Could not generate the QR code.');
    }
    this.isGenerating.set(false);
  }

  // A code left on screen overnight no longer works, so it is taken down.
  discardOldCode(now: Date = new Date()): void {
    const qr = this.qr();
    if (qr && qr.date !== manilaDate(now)) {
      this.qr.set(null);
    }
  }
}
