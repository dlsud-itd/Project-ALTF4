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
  NotificationTagSeverity,
  notificationLinkLabel,
  notificationRoute,
  notificationTypeSeverity,
  PatientNotificationsStore,
} from './patient-notifications.store';

// Patient notifications page backed by the authenticated notifications API.
@Component({
  selector: 'app-patient-notifications',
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
  templateUrl: './notifications.component.html',
  styleUrl: './notifications.component.scss',
})
export class PatientNotificationsComponent extends UserNotificationsPageBase {
  constructor() {
    super(inject(PatientNotificationsStore));
  }

  typeSeverity(type: NotificationType): NotificationTagSeverity {
    return notificationTypeSeverity(type);
  }

  routeFor(type: NotificationType): string | null {
    return notificationRoute(type);
  }

  linkLabel(type: NotificationType): string {
    return notificationLinkLabel(type);
  }
}
