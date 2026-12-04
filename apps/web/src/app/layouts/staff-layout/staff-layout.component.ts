import {
  Component,
  computed,
  DestroyRef,
  ElementRef,
  HostListener,
  inject,
  OnInit,
  signal,
} from '@angular/core';
import { DatePipe } from '@angular/common';
import { toSignal } from '@angular/core/rxjs-interop';
import {
  NavigationEnd,
  Router,
  RouterLink,
  RouterLinkActive,
  RouterOutlet,
} from '@angular/router';
import { filter, map, startWith } from 'rxjs';
import { Button } from 'primeng/button';
import { Tag } from 'primeng/tag';
import { NotificationType } from '@core/models';
import { AuthService } from '@core/services';
import {
  StaffNotificationTagSeverity,
  staffNotificationLinkLabel,
  staffNotificationRoute,
  staffNotificationTypeSeverity,
  StaffNotificationsStore,
} from '../../pages/staff/notifications/staff-notifications.store';
import {
  AdminNotificationTagSeverity,
  adminNotificationLinkLabel,
  adminNotificationRoute,
  adminNotificationTypeSeverity,
  AdminNotificationsStore,
} from '../../pages/admin/notifications/admin-notifications.store';

const WALK_IN_ROUTE = '/staff/walk-in';
const WALK_IN_TITLE = 'Walk-in';
const WALK_IN_SUBTITLE = 'Create a ticket for a patient who is on site';
const SCHEDULE_ROUTE = '/staff/schedule';
const SCHEDULE_TITLE = 'Slot Schedule';
const SCHEDULE_SUBTITLE = 'Upcoming clinic slots';
const PAST_APPOINTMENTS_ROUTE = '/staff/past-appointments';
const PAST_APPOINTMENTS_TITLE = 'Bookings history';
const PAST_APPOINTMENTS_SUBTITLE =
  'Archive of all past patient consultations and appointment outcomes';
const SETTINGS_ROUTE = '/staff/settings';
const SETTINGS_TITLE = 'Settings';
const SETTINGS_SUBTITLE =
  'Manage your display name, notifications, and account security';
const NOTIFICATIONS_ROUTE = '/staff/notifications';
const NOTIFICATIONS_TITLE = 'Notifications';
const NOTIFICATIONS_SUBTITLE =
  'Live updates on bookings, cancellations, and clinic queue activity';
const MAX_BADGE_COUNT = 9;
const DASHBOARD_ROUTE = '/staff/dashboard';
const DASHBOARD_TITLE = 'Dashboard';
const DASHBOARD_SUBTITLE = 'Walk-in queue with a 3-minute grace period';

// Admin Routes
const ADMIN_DASHBOARD_ROUTE = '/admin/dashboard';
const ADMIN_DASHBOARD_TITLE = 'Admin Overview';
const ADMIN_DASHBOARD_SUBTITLE =
  'System statistics and administrative control center';
const ADMIN_USERS_ROUTE = '/admin/users';
const ADMIN_USERS_TITLE = 'User Management';
const ADMIN_USERS_SUBTITLE =
  'Registry, role assignments, and account authorization';
const ADMIN_APPOINTMENTS_ROUTE = '/admin/appointments';
const ADMIN_APPOINTMENTS_TITLE = 'Appointments Master';
const ADMIN_APPOINTMENTS_SUBTITLE =
  'Complete institutional consultations and booking record';
const ADMIN_AUDIT_ROUTE = '/admin/audit-logs';
const ADMIN_AUDIT_TITLE = 'Audit Trail';
const ADMIN_AUDIT_SUBTITLE =
  'Immutable activity history and security operations';
const ADMIN_REPORTS_ROUTE = '/admin/reports';
const ADMIN_REPORTS_TITLE = 'Reports';
const ADMIN_REPORTS_SUBTITLE =
  'Generate, preview, and export clinic summaries, activity, and audit logs';
const ADMIN_NOTIFICATIONS_ROUTE = '/admin/notifications';
const ADMIN_NOTIFICATIONS_TITLE = 'Admin Notifications';
const ADMIN_NOTIFICATIONS_SUBTITLE =
  'Account lifecycle, clinic disruption, and system delivery alerts';
const ADMIN_SETTINGS_ROUTE = '/admin/settings';
const ADMIN_SETTINGS_TITLE = 'Settings';
const ADMIN_SETTINGS_SUBTITLE =
  'Manage your account details, notifications, security, and system maintenance';

// Title and subtitle shown on the left of the desktop top bar.
interface PageHeader {
  title: string;
  subtitle: string;
}

// Layout wrapping the authenticated staff operations console with persistent sidebar navigation.
@Component({
  selector: 'app-staff-layout',
  standalone: true,
  imports: [RouterOutlet, RouterLink, RouterLinkActive, Button, Tag, DatePipe],
  templateUrl: './staff-layout.component.html',
  styleUrl: './staff-layout.component.scss',
})
export class StaffLayoutComponent implements OnInit {
  private readonly authService = inject(AuthService);
  private readonly router = inject(Router);
  private readonly staffNotificationsStore = inject(StaffNotificationsStore);
  private readonly adminNotificationsStore = inject(AdminNotificationsStore);
  private readonly destroyRef = inject(DestroyRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  private readonly activeNotificationsStore = computed(() =>
    this.isAdmin() ? this.adminNotificationsStore : this.staffNotificationsStore,
  );
  readonly notificationsRoute = computed((): string =>
    this.isAdmin() ? ADMIN_NOTIFICATIONS_ROUTE : NOTIFICATIONS_ROUTE,
  );
  readonly settingsRoute = computed((): string =>
    this.isAdmin() ? ADMIN_SETTINGS_ROUTE : SETTINGS_ROUTE,
  );

  readonly staffName = computed(
    (): string => this.authService.currentUser()?.fullName ?? 'Staff Nurse',
  );
  readonly staffRole = computed(
    (): string => this.authService.currentUser()?.role ?? 'STAFF',
  );
  readonly isAdmin = computed(
    (): boolean => this.staffRole().toUpperCase() === 'ADMIN',
  );
  readonly staffEmail = computed(
    (): string => this.authService.currentUser()?.email ?? '',
  );
  readonly staffInitial = computed((): string =>
    this.staffName().charAt(0).toUpperCase(),
  );
  readonly roleLabel = computed((): string =>
    this.isAdmin() ? 'Admin' : 'Staff',
  );
  readonly isProfileMenuOpen = signal<boolean>(false);
  private readonly currentUrl = toSignal(
    this.router.events.pipe(
      filter((event): event is NavigationEnd => event instanceof NavigationEnd),
      map((event: NavigationEnd): string => event.urlAfterRedirects),
      startWith(this.router.url),
    ),
    { initialValue: this.router.url },
  );

  // Phone header search. Remembering the page closes it after navigating away.
  private readonly searchUrl = signal<string | null>(null);
  readonly isSearchOpen = computed(
    (): boolean => this.searchUrl() === this.currentUrl(),
  );

  toggleSearch(): void {
    const open = !this.isSearchOpen();
    this.searchUrl.set(open ? this.currentUrl() : null);
    if (open) {
      setTimeout(() =>
        this.host.nativeElement
          .querySelector<HTMLInputElement>('.portal-main .search-box input')
          ?.focus(),
      );
    }
  }

  // Title and subtitle for the top bar.
  readonly pageHeader = computed((): PageHeader | null => {
    const url = this.currentUrl();
    if (url.startsWith(ADMIN_DASHBOARD_ROUTE)) {
      return {
        title: ADMIN_DASHBOARD_TITLE,
        subtitle: ADMIN_DASHBOARD_SUBTITLE,
      };
    }
    if (url.startsWith(ADMIN_USERS_ROUTE)) {
      return { title: ADMIN_USERS_TITLE, subtitle: ADMIN_USERS_SUBTITLE };
    }
    if (url.startsWith(ADMIN_APPOINTMENTS_ROUTE)) {
      return {
        title: ADMIN_APPOINTMENTS_TITLE,
        subtitle: ADMIN_APPOINTMENTS_SUBTITLE,
      };
    }
    if (url.startsWith(ADMIN_AUDIT_ROUTE)) {
      return { title: ADMIN_AUDIT_TITLE, subtitle: ADMIN_AUDIT_SUBTITLE };
    }
    if (url.startsWith(ADMIN_REPORTS_ROUTE)) {
      return { title: ADMIN_REPORTS_TITLE, subtitle: ADMIN_REPORTS_SUBTITLE };
    }
    if (url.startsWith(ADMIN_NOTIFICATIONS_ROUTE)) {
      return {
        title: ADMIN_NOTIFICATIONS_TITLE,
        subtitle: ADMIN_NOTIFICATIONS_SUBTITLE,
      };
    }
    if (url.startsWith(ADMIN_SETTINGS_ROUTE)) {
      return {
        title: ADMIN_SETTINGS_TITLE,
        subtitle: ADMIN_SETTINGS_SUBTITLE,
      };
    }
    if (url.startsWith(DASHBOARD_ROUTE)) {
      return { title: DASHBOARD_TITLE, subtitle: DASHBOARD_SUBTITLE };
    }
    if (url.startsWith(WALK_IN_ROUTE)) {
      return { title: WALK_IN_TITLE, subtitle: WALK_IN_SUBTITLE };
    }
    if (url.startsWith(SCHEDULE_ROUTE)) {
      return { title: SCHEDULE_TITLE, subtitle: SCHEDULE_SUBTITLE };
    }
    if (url.startsWith(PAST_APPOINTMENTS_ROUTE)) {
      return {
        title: PAST_APPOINTMENTS_TITLE,
        subtitle: PAST_APPOINTMENTS_SUBTITLE,
      };
    }
    if (url.startsWith(SETTINGS_ROUTE)) {
      return { title: SETTINGS_TITLE, subtitle: SETTINGS_SUBTITLE };
    }
    if (url.startsWith(NOTIFICATIONS_ROUTE)) {
      return { title: NOTIFICATIONS_TITLE, subtitle: NOTIFICATIONS_SUBTITLE };
    }
    return null;
  });

  // Pages with light surface background.
  readonly hasWhitePageBg = computed((): boolean => {
    const url = this.currentUrl();
    return (
      url.startsWith(DASHBOARD_ROUTE) ||
      url.startsWith(PAST_APPOINTMENTS_ROUTE) ||
      url.startsWith('/admin')
    );
  });
  readonly isMobileMenuOpen = signal<boolean>(false);
  readonly isCollapsed = signal<boolean>(false);
  // True while a page shows a side panel: the sidebar then floats over the
  // page when expanded instead of pushing it aside.
  readonly isSidePanelOpen = signal<boolean>(false);
  private wasCollapsedBeforePanel = false;

  readonly notifications = computed(() =>
    this.activeNotificationsStore().notifications(),
  );
  readonly unreadCount = computed(() =>
    this.activeNotificationsStore().unreadCount(),
  );
  readonly notificationsLoading = computed(() =>
    this.activeNotificationsStore().isLoading(),
  );
  readonly notificationsError = computed(() =>
    this.activeNotificationsStore().loadError(),
  );
  readonly notificationActionError = computed(() =>
    this.activeNotificationsStore().actionError(),
  );
  readonly isNotificationsOpen = signal<boolean>(false);
  readonly unreadLabel = computed((): string =>
    this.unreadCount() > MAX_BADGE_COUNT
      ? `${MAX_BADGE_COUNT}+`
      : String(this.unreadCount()),
  );

  ngOnInit(): void {
    const store = this.activeNotificationsStore();
    store.load();
    store.connectLiveUpdates();
    this.destroyRef.onDestroy(() => {
      this.staffNotificationsStore.disconnectLiveUpdates();
      this.adminNotificationsStore.disconnectLiveUpdates();
    });
  }

  toggleMobileMenu(): void {
    this.isMobileMenuOpen.update((open: boolean): boolean => !open);
  }

  closeMobileMenu(): void {
    this.isMobileMenuOpen.set(false);
  }

  // Switches the desktop sidebar between the full menu and the icon rail.
  toggleCollapsed(): void {
    this.isCollapsed.update((collapsed: boolean): boolean => !collapsed);
  }

  // Collapses the sidebar while a side panel is open, then restores it.
  setSidePanelOpen(isOpen: boolean): void {
    if (isOpen === this.isSidePanelOpen()) {
      return;
    }
    this.isSidePanelOpen.set(isOpen);
    if (isOpen) {
      this.wasCollapsedBeforePanel = this.isCollapsed();
      this.isCollapsed.set(true);
    } else {
      this.isCollapsed.set(this.wasCollapsedBeforePanel);
    }
  }

  toggleProfileMenu(): void {
    this.isNotificationsOpen.set(false);
    this.isProfileMenuOpen.update((open: boolean): boolean => !open);
  }

  closeProfileMenu(): void {
    this.isProfileMenuOpen.set(false);
  }

  toggleNotifications(): void {
    this.isProfileMenuOpen.set(false);
    this.isNotificationsOpen.update((open: boolean): boolean => !open);
  }

  closeNotifications(): void {
    this.isNotificationsOpen.set(false);
  }

  markNotificationRead(id: number): void {
    this.activeNotificationsStore().markAsRead(id);
  }

  markNotificationUnread(id: number): void {
    this.activeNotificationsStore().markAsUnread(id);
  }

  markAllNotificationsRead(): void {
    this.activeNotificationsStore().markAllAsRead();
  }

  retryNotifications(): void {
    this.activeNotificationsStore().load(true);
  }

  typeSeverity(
    type: NotificationType,
  ): StaffNotificationTagSeverity | AdminNotificationTagSeverity {
    return this.isAdmin()
      ? adminNotificationTypeSeverity(type)
      : staffNotificationTypeSeverity(type);
  }

  routeFor(type: NotificationType): string | null {
    return this.isAdmin()
      ? adminNotificationRoute(type)
      : staffNotificationRoute(type);
  }

  linkLabel(type: NotificationType): string {
    return this.isAdmin()
      ? adminNotificationLinkLabel(type)
      : staffNotificationLinkLabel(type);
  }

  // Closes the profile/notifications dropdown on an outside click or Escape.
  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent): void {
    const root = this.host.nativeElement;
    const target = event.target as Node;
    const menu = root.querySelector('.profile-menu');
    const bell = root.querySelector('.notifications-menu');
    if (menu && !menu.contains(target)) {
      this.closeProfileMenu();
    }
    if (bell && !bell.contains(target)) {
      this.closeNotifications();
    }

    // With a side panel open, a click outside the sidebar collapses it again.
    const sidebar = root.querySelector('.portal-sidebar');
    if (this.isSidePanelOpen() && !sidebar?.contains(target)) {
      this.isCollapsed.set(true);
    }
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    this.closeProfileMenu();
    this.closeNotifications();
  }

  onLogout(): void {
    this.closeProfileMenu();
    this.authService.performLogout();
  }
}
