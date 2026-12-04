import {
  HttpErrorResponse,
  HttpEvent,
  HttpHandlerFn,
  HttpInterceptorFn,
  HttpRequest,
} from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { Observable, catchError, throwError } from 'rxjs';
import { AuthService } from '../services/auth.service';
import { MaintenanceService } from '../services/maintenance.service';

const HTTP_UNAUTHORIZED = 401;
const HTTP_SERVICE_UNAVAILABLE = 503;
const SESSION_EXEMPT_PATHS: string[] = [
  '/auth/login',
  '/auth/register',
  '/auth/logout',
];

const isSessionExempt = (url: string): boolean =>
  SESSION_EXEMPT_PATHS.some((path: string): boolean => url.includes(path));

// Injects the JWT bearer token into outbound HTTP requests and handles unexpected 401/maintenance responses.
export const authInterceptor: HttpInterceptorFn = (
  req: HttpRequest<unknown>,
  next: HttpHandlerFn,
): Observable<HttpEvent<unknown>> => {
  const authService: AuthService = inject(AuthService);
  const maintenanceService: MaintenanceService = inject(MaintenanceService);
  const router: Router = inject(Router);
  const token: string | null = authService.getToken();

  let modifiedReq = req;
  if (token && !req.headers.has('Authorization')) {
    modifiedReq = req.clone({
      headers: req.headers.set('Authorization', `Bearer ${token}`),
    });
  }

  return next(modifiedReq).pipe(
    catchError((error: HttpErrorResponse): Observable<HttpEvent<unknown>> => {
      const errorBody =
        typeof error.error === 'object' && error.error !== null
          ? (error.error as { code?: string })
          : null;

      if (
        error.status === HTTP_SERVICE_UNAVAILABLE &&
        errorBody?.code === 'MAINTENANCE_MODE'
      ) {
        maintenanceService.setLocalStatus(true);
        const role = authService.currentUser()?.role?.toUpperCase();
        if (!req.url.includes('/auth/login') && role !== 'ADMIN') {
          authService.clearSession();
          void router.navigate(['/maintenance']);
        }
        return throwError(() => error);
      }

      if (error.status === HTTP_UNAUTHORIZED && !isSessionExempt(req.url)) {
        authService.clearSession();
        void router.navigate(['/login'], {
          queryParams: { returnUrl: router.url },
        });
      }
      return throwError(() => error);
    }),
  );
};