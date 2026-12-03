import { inject } from '@angular/core';
import {
  ActivatedRouteSnapshot,
  CanActivateFn,
  Router,
  RouterStateSnapshot,
} from '@angular/router';
import { AuthService } from '../services/auth.service';
import { MaintenanceService } from '../services/maintenance.service';

// Prevents unauthenticated, deactivated, or maintenance-locked users from accessing protected routes.
export const authGuard: CanActivateFn = (
  _route: ActivatedRouteSnapshot,
  state: RouterStateSnapshot,
): boolean => {
  const authService: AuthService = inject(AuthService);
  const maintenanceService: MaintenanceService = inject(MaintenanceService);
  const router: Router = inject(Router);

  if (!authService.isAuthenticated()) {
    void router.navigate(['/login'], {
      queryParams: { returnUrl: state.url },
    });
    return false;
  }

  const user = authService.currentUser();
  if (user && !user.isActive) {
    authService.clearSession();
    void router.navigate(['/login'], {
      queryParams: { error: 'inactive' },
    });
    return false;
  }

  if (
    maintenanceService.isMaintenanceMode() &&
    user?.role?.toUpperCase() !== 'ADMIN'
  ) {
    authService.clearSession();
    void router.navigate(['/maintenance']);
    return false;
  }

  return true;
};
