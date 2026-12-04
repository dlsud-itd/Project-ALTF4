import { Component, effect, input, output } from '@angular/core';

const AUTO_DISMISS_MS = 5000;

export enum NoticeVariant {
  INFO = 'info',
  SUCCESS = 'success',
  WARNING = 'warning',
  ERROR = 'error',
}

@Component({
  selector: 'app-notice',
  standalone: true,
  templateUrl: './notice.component.html',
  styleUrl: './notice.component.scss',
  host: {
    '[class.notice-visible]': 'message() !== null',
    '[attr.aria-hidden]': 'message() === null',
  },
})
export class NoticeComponent {
  readonly message = input<string | null>(null);
  readonly variant = input<NoticeVariant>(NoticeVariant.INFO);
  readonly dismiss = output<void>();

  readonly NoticeVariant = NoticeVariant;

  constructor() {
    // Each new message closes itself; a replaced or closed one drops its timer.
    effect((onCleanup) => {
      if (this.message() === null) return;
      const timer = setTimeout(() => this.onDismiss(), AUTO_DISMISS_MS);
      onCleanup(() => clearTimeout(timer));
    });
  }

  onDismiss(): void {
    this.dismiss.emit();
  }
}
