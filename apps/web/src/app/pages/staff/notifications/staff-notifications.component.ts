import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  OnInit,
  signal,
} from '@angular/core';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { Tag } from 'primeng/tag';
import { NotificationType } from '@core/models';
import { AuthService } from '@core/services';
import {
  EmptyStateComponent,
  ErrorStateComponent,
  LoadingSkeletonComponent,
} from '@shared/ui';
import {
  StaffNotificationTagSeverity,
  staffNotificationLinkLabel,
  staffNotificationRoute,
  staffNotificationTypeSeverity,
  StaffNotificationsStore,
} from './staff-notifications.store';

const SKELETON_LINES = 5;

@Component({
  selector: 'app-staff-notifications',
  standalone: true,
  imports: [
    DatePipe,
    RouterLink,
    Tag,
    EmptyStateComponent,
    ErrorStateComponent,
    LoadingSkeletonComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './staff-notifications.component.html',
  styleUrl: './staff-notifications.component.scss',
})
export class StaffNotificationsComponent implements OnInit {
  private readonly store = inject(StaffNotificationsStore);
  private readonly authService = inject(AuthService);

  readonly skeletonLines = SKELETON_LINES;
  readonly notifications = this.store.notifications;
  readonly unreadCount = this.store.unreadCount;
  readonly isLoading = this.store.isLoading;
  readonly loadError = this.store.loadError;
  readonly actionError = this.store.actionError;
  private readonly selectedIds = signal<ReadonlySet<number>>(new Set());
  readonly filter = signal<'all' | 'unread'>('all');
  readonly visibleNotifications = computed(() =>
    this.filter() === 'unread'
      ? this.notifications().filter((item) => !item.isRead)
      : this.notifications(),
  );
  readonly isAllSelected = computed((): boolean => {
    const items = this.visibleNotifications();
    return items.length > 0 && items.every((item) => this.isSelected(item.id));
  });
  readonly selectedUnreadCount = computed(
    (): number => this.selectedUnread().length,
  );
  readonly selectedReadCount = computed(
    (): number => this.selectedRead().length,
  );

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
    this.selectedIds.set(
      this.isAllSelected()
        ? new Set()
        : new Set(this.visibleNotifications().map((item) => item.id)),
    );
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

  private selectedRead() {
    return this.notifications().filter(
      (item) => item.isRead && this.isSelected(item.id),
    );
  }

  private selectedUnread() {
    return this.notifications().filter(
      (item) => !item.isRead && this.isSelected(item.id),
    );
  }

  typeSeverity(type: NotificationType): StaffNotificationTagSeverity {
    return staffNotificationTypeSeverity(type);
  }

  routeFor(type: NotificationType): string | null {
    return staffNotificationRoute(type, this.authService.currentUser()?.role);
  }

  linkLabel(type: NotificationType): string {
    return staffNotificationLinkLabel(
      type,
      this.authService.currentUser()?.role,
    );
  }
}
