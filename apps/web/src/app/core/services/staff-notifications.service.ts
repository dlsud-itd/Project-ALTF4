import { HttpClient } from '@angular/common/http';
import { Injectable, NgZone } from '@angular/core';
import { ApiConfigService } from './api-config.service';
import { BaseNotificationsApiService } from './notifications-api.base';

@Injectable({ providedIn: 'root' })
export class StaffNotificationsService extends BaseNotificationsApiService {
  constructor(
    http: HttpClient,
    apiConfig: ApiConfigService,
    zone: NgZone,
  ) {
    super(http, apiConfig, zone, 'staff/notifications');
  }
}
