import {
  ChangeDetectionStrategy,
  Component,
  inject,
  OnInit,
} from '@angular/core';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { Button } from 'primeng/button';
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
    Button,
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

  ngOnInit(): void {
    this.store.load();
  }

  load(): void {
    this.store.load(true);
  }

  markAsRead(id: number): void {
    this.store.markAsRead(id);
  }

  markAllAsRead(): void {
    this.store.markAllAsRead();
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
