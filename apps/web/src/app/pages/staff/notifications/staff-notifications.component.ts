import {
  ChangeDetectionStrategy,
  Component,
  inject,
} from '@angular/core';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { Tag } from 'primeng/tag';
import { NotificationType } from '@core/models';
import { AuthService } from '@core/services';
import { UserNotificationsPageBase } from '@core/services/user-notifications-page.base';
import {
  EmptyStateComponent,
  ErrorStateComponent,
  LoadingSkeletonComponent,
  PaginatorComponent,
} from '@shared/ui';
import {
  StaffNotificationTagSeverity,
  staffNotificationLinkLabel,
  staffNotificationRoute,
  staffNotificationTypeSeverity,
  StaffNotificationsStore,
} from './staff-notifications.store';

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
    PaginatorComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './staff-notifications.component.html',
  styleUrl: './staff-notifications.component.scss',
})
export class StaffNotificationsComponent extends UserNotificationsPageBase {
  private readonly authService = inject(AuthService);

  constructor() {
    super(inject(StaffNotificationsStore));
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
