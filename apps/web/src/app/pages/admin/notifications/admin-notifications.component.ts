import {
  ChangeDetectionStrategy,
  Component,
  inject,
} from '@angular/core';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { Tag } from 'primeng/tag';
import { NotificationType } from '@core/models';
import { UserNotificationsPageBase } from '@core/services/user-notifications-page.base';
import {
  EmptyStateComponent,
  ErrorStateComponent,
  LoadingSkeletonComponent,
  PaginatorComponent,
} from '@shared/ui';
import {
  AdminNotificationTagSeverity,
  adminNotificationLinkLabel,
  adminNotificationRoute,
  adminNotificationTypeSeverity,
  AdminNotificationsStore,
} from './admin-notifications.store';

@Component({
  selector: 'app-admin-notifications',
  standalone: true,
  imports: [
    DatePipe,
    RouterLink,
    Tag,
    EmptyStateComponent,
    ErrorStateComponent,
    LoadingSkeletonComponent,
    PaginatorComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './admin-notifications.component.html',
  styleUrl: './admin-notifications.component.scss',
})
export class AdminNotificationsComponent extends UserNotificationsPageBase {
  constructor() {
    super(inject(AdminNotificationsStore));
  }

  typeSeverity(type: NotificationType): AdminNotificationTagSeverity {
    return adminNotificationTypeSeverity(type);
  }

  routeFor(type: NotificationType): string | null {
    return adminNotificationRoute(type);
  }

  linkLabel(type: NotificationType): string {
    return adminNotificationLinkLabel(type);
  }
}
