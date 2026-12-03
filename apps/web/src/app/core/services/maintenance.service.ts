import { Injectable, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, catchError, map, of, tap } from 'rxjs';
import { SystemStatusResponse } from '../models/auth.models';
import { ApiConfigService } from './api-config.service';

@Injectable({
  providedIn: 'root',
})
export class MaintenanceService {
  private readonly http = inject(HttpClient);
  private readonly apiConfig = inject(ApiConfigService);

  readonly isMaintenanceMode = signal<boolean>(false);

  checkStatus(): Observable<boolean> {
    return this.http
      .get<SystemStatusResponse>(`${this.apiConfig.apiUrl}/system/status`)
      .pipe(
        tap((res) => this.isMaintenanceMode.set(Boolean(res.maintenanceMode))),
        map((res) => Boolean(res.maintenanceMode)),
        catchError(() => of(this.isMaintenanceMode())),
      );
  }

  setLocalStatus(enabled: boolean): void {
    this.isMaintenanceMode.set(enabled);
  }
}
