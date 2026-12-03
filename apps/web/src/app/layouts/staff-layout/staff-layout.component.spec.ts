import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { AuthService } from '@core/services';
import { StaffLayoutComponent } from './staff-layout.component';

describe('StaffLayoutComponent', () => {
  let component: StaffLayoutComponent;
  let fixture: ComponentFixture<StaffLayoutComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [StaffLayoutComponent],
      providers: [provideRouter([]), provideHttpClient()],
    }).compileComponents();

    fixture = TestBed.createComponent(StaffLayoutComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('should render sidebar navigation links for Dashboard, Walk-in, Schedule, Bookings history and Settings', () => {
    const navItems = Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll(
        '.sidebar-nav .nav-link',
      ),
    ).map((item) => item.textContent?.trim());

    expect(navItems).toEqual(['Dashboard', 'Walk-in', 'Schedule', 'Bookings history', 'Settings']);
    expect(component.settingsRoute()).toBe('/staff/settings');
  });

  it('should display brand title in the sidebar', () => {
    const brandTitle = (fixture.nativeElement as HTMLElement).querySelector(
      '.brand-name',
    );
    expect(brandTitle?.textContent).toContain('ClinicQueue');
  });

  it('should toggle and close mobile menu', () => {
    expect(component.isMobileMenuOpen()).toBeFalse();

    component.toggleMobileMenu();
    expect(component.isMobileMenuOpen()).toBeTrue();

    component.closeMobileMenu();
    expect(component.isMobileMenuOpen()).toBeFalse();
  });

  it('shows Reports nav link and routes notifications to /admin/notifications for admins', () => {
    const authService = TestBed.inject(AuthService);
    authService.currentUser.set({
      id: 1,
      fullName: 'Admin User',
      email: 'admin@dlsud.edu.ph',
      role: 'ADMIN',
      isActive: true,
    });
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    const hrefs = Array.from(element.querySelectorAll('.sidebar-nav a')).map(
      (a) => a.getAttribute('href'),
    );
    expect(hrefs).toContain('/admin/reports');
    expect(hrefs).toContain('/admin/settings');
    expect(component.notificationsRoute()).toBe('/admin/notifications');
    expect(component.settingsRoute()).toBe('/admin/settings');
  });
});
