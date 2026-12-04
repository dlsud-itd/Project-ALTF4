import { Component, OnInit, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Button } from 'primeng/button';
import { MaintenanceService } from '@core/services';
import { AuthBrandComponent, AuthCardComponent } from '@shared/ui';

@Component({
  selector: 'app-maintenance',
  standalone: true,
  imports: [RouterLink, Button, AuthBrandComponent, AuthCardComponent],
  templateUrl: './maintenance.component.html',
  styleUrl: './maintenance.component.scss',
})
export class MaintenanceComponent implements OnInit {
  private readonly maintenanceService = inject(MaintenanceService);
  private readonly router = inject(Router);

  readonly checking = signal<boolean>(false);
  readonly stillInMaintenance = signal<boolean>(true);

  ngOnInit(): void {
    this.recheckStatus();
  }

  recheckStatus(): void {
    this.checking.set(true);
    this.maintenanceService.checkStatus().subscribe((enabled) => {
      this.checking.set(false);
      this.stillInMaintenance.set(enabled);
      if (!enabled) {
        void this.router.navigate(['/login']);
      }
    });
  }
}
