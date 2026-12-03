import { Injectable, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, catchError, map, of, tap } from 'rxjs';
import {
  ClinicHours,
  ClinicHoursPreview,
  SystemStatusResponse,
  UpdateClinicHoursRequest,
  UpdateClinicHoursResponse,
} from '../models/auth.models';
import { DEFAULT_CLINIC_HOURS } from '../utils/slot.util';
import { ApiConfigService } from './api-config.service';

@Injectable({
  providedIn: 'root',
})
export class MaintenanceService {
  private readonly http = inject(HttpClient);
  private readonly apiConfig = inject(ApiConfigService);

  readonly isMaintenanceMode = signal<boolean>(false);
  // The administrator's clinic hours, or the default ones until they arrive.
  readonly clinicHours = signal<ClinicHours>(DEFAULT_CLINIC_HOURS);

  checkStatus(): Observable<boolean> {
    return this.http
      .get<SystemStatusResponse>(`${this.apiConfig.apiUrl}/system/status`)
      .pipe(
        tap((res) => {
          this.isMaintenanceMode.set(Boolean(res.maintenanceMode));
          if (res.clinicHours) {
            this.clinicHours.set(res.clinicHours);
          }
        }),
        map((res) => Boolean(res.maintenanceMode)),
        catchError(() => of(this.isMaintenanceMode())),
      );
  }

  getClinicHours(): Observable<ClinicHours> {
    return this.http
      .get<SystemStatusResponse>(`${this.apiConfig.apiUrl}/system/status`)
      .pipe(map((res) => res.clinicHours as ClinicHours));
  }

  previewClinicHours(regenerateFrom: string): Observable<ClinicHoursPreview> {
    return this.http.get<ClinicHoursPreview>(
      `${this.apiConfig.apiUrl}/system/clinic-hours/preview`,
      { params: { regenerateFrom } },
    );
  }

  updateClinicHours(
    request: UpdateClinicHoursRequest,
  ): Observable<UpdateClinicHoursResponse> {
    return this.http.patch<UpdateClinicHoursResponse>(
      `${this.apiConfig.apiUrl}/system/clinic-hours`,
      request,
    );
  }

  setLocalStatus(enabled: boolean): void {
    this.isMaintenanceMode.set(enabled);
  }
}
