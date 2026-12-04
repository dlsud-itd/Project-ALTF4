import { Directive, OnInit, computed, effect, signal } from '@angular/core';
import { PatientNotification } from '../models';
import { UserNotificationsStoreBase } from './user-notifications-store.base';

export const NOTIFICATION_SKELETON_LINES = 5;
export const DEFAULT_NOTIFICATIONS_PAGE_SIZE = 10;
export const NOTIFICATION_ROWS_PER_PAGE_OPTIONS = [10, 25, 50];

/**
 * Shared state, bulk selection, and client-side pagination for notification inbox pages.
 */
@Directive()
export abstract class UserNotificationsPageBase implements OnInit {
  readonly skeletonLines = NOTIFICATION_SKELETON_LINES;
  readonly rowsPerPageOptions = NOTIFICATION_ROWS_PER_PAGE_OPTIONS;

  readonly notifications: UserNotificationsStoreBase['notifications'];
  readonly unreadCount: UserNotificationsStoreBase['unreadCount'];
  readonly isLoading: UserNotificationsStoreBase['isLoading'];
  readonly loadError: UserNotificationsStoreBase['loadError'];
  readonly actionError: UserNotificationsStoreBase['actionError'];

  private readonly selectedIds = signal<ReadonlySet<number>>(new Set());
  readonly filter = signal<'all' | 'unread'>('all');
  readonly first = signal(0);
  readonly rows = signal(DEFAULT_NOTIFICATIONS_PAGE_SIZE);

  readonly visibleNotifications = computed(() =>
    this.filter() === 'unread'
      ? this.notifications().filter((item) => !item.isRead)
      : this.notifications(),
  );

  // Clamp offset so shrinking lists (e.g. marking items read in the Unread tab) never leave an empty trailing page.
  readonly effectiveFirst = computed(() => {
    const total = this.visibleNotifications().length;
    const size = Math.max(1, this.rows());
    if (total === 0) {
      return 0;
    }
    const maxFirst = Math.floor((total - 1) / size) * size;
    return Math.min(Math.max(0, this.first()), maxFirst);
  });

  readonly pagedNotifications = computed(() => {
    const start = this.effectiveFirst();
    return this.visibleNotifications().slice(start, start + this.rows());
  });

  readonly isAllSelected = computed((): boolean => {
    const items = this.pagedNotifications();
    return items.length > 0 && items.every((item) => this.isSelected(item.id));
  });

  readonly selectedUnreadCount = computed(
    (): number => this.selectedUnread().length,
  );

  readonly selectedReadCount = computed(
    (): number => this.selectedRead().length,
  );

  protected constructor(protected readonly store: UserNotificationsStoreBase) {
    this.notifications = store.notifications;
    this.unreadCount = store.unreadCount;
    this.isLoading = store.isLoading;
    this.loadError = store.loadError;
    this.actionError = store.actionError;

    effect(() => {
      const clamped = this.effectiveFirst();
      if (this.first() !== clamped) {
        this.first.set(clamped);
      }
    });
  }

  ngOnInit(): void {
    this.store.load();
  }

  load(): void {
    this.store.load(true);
  }

  markAsRead(id: number): void {
    this.store.markAsRead(id);
  }

  markAsUnread(id: number): void {
    this.store.markAsUnread(id);
  }

  markAllAsRead(): void {
    this.store.markAllAsRead();
  }

  setFilter(filter: 'all' | 'unread'): void {
    this.filter.set(filter);
    this.first.set(0);
    this.selectedIds.set(new Set());
  }

  isSelected(id: number): boolean {
    return this.selectedIds().has(id);
  }

  toggleSelected(id: number): void {
    const next = new Set(this.selectedIds());
    if (!next.delete(id)) next.add(id);
    this.selectedIds.set(next);
  }

  toggleAll(): void {
    const pageIds = this.pagedNotifications().map((item) => item.id);
    if (pageIds.length === 0) {
      return;
    }

    const selectPage = !this.isAllSelected();
    this.selectedIds.update((current) => {
      const next = new Set(current);
      for (const id of pageIds) {
        if (selectPage) {
          next.add(id);
        } else {
          next.delete(id);
        }
      }
      return next;
    });
  }

  // Uses the single bulk request when every unread notification is ticked.
  markSelectedAsRead(): void {
    const selected = this.selectedUnread();
    if (selected.length > 0 && selected.length === this.unreadCount()) {
      this.markAllAsRead();
    } else {
      selected.forEach((item) => this.markAsRead(item.id));
    }
    this.selectedIds.set(new Set());
  }

  markSelectedAsUnread(): void {
    this.selectedRead().forEach((item) => this.markAsUnread(item.id));
    this.selectedIds.set(new Set());
  }

  private selectedRead(): PatientNotification[] {
    return this.notifications().filter(
      (item) => item.isRead && this.isSelected(item.id),
    );
  }

  private selectedUnread(): PatientNotification[] {
    return this.notifications().filter(
      (item) => !item.isRead && this.isSelected(item.id),
    );
  }
}
