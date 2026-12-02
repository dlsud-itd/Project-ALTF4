import { Component, input } from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { SelectButton } from 'primeng/selectbutton';
import { VerificationChannel } from '@core/models';

export type VerificationChannelOption = {
  label: string;
  value: VerificationChannel;
  icon: string;
};

const CHANNEL_OPTIONS: VerificationChannelOption[] = [
  { label: 'Email', value: VerificationChannel.EMAIL, icon: 'pi-envelope' },
  { label: 'SMS', value: VerificationChannel.SMS, icon: 'pi-mobile' },
];

/** Theme-aligned toggle allowing users to select Email or SMS OTP verification. */
@Component({
  selector: 'app-verification-channel-selector',
  standalone: true,
  imports: [ReactiveFormsModule, SelectButton],
  template: `
    <p-selectbutton
      [options]="options()"
      optionLabel="label"
      optionValue="value"
      [allowEmpty]="false"
      [formControl]="control()"
    >
      <ng-template #item let-item>
        <span class="channel-option">
          <i class="pi" [class]="item.icon" aria-hidden="true"></i>
          <span>{{ item.label }}</span>
        </span>
      </ng-template>
    </p-selectbutton>
  `,
  styles: `
    :host {
      display: block;
      --p-togglebutton-background: #fff;
      --p-togglebutton-color: var(--text-main);
      --p-togglebutton-border-color: var(--surface-200);
      --p-togglebutton-hover-background: #f3f6f5;
      --p-togglebutton-checked-background: #e4f2ef;
      --p-togglebutton-checked-color: #043536;
      --p-togglebutton-checked-border-color: var(--auth-primary);
      --p-togglebutton-content-checked-background: transparent;
      --p-togglebutton-content-checked-shadow: none;
    }
    :host ::ng-deep {
      .p-selectbutton {
        display: flex;
        gap: 8px;
      }
      .p-togglebutton {
        flex: 1;
        border-radius: 8px !important;
        border-width: 1px !important;
        border-style: solid !important;
      }
      .channel-option {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        font-weight: 600;
      }
    }
  `,
})
export class VerificationChannelSelectorComponent {
  readonly control = input.required<FormControl<VerificationChannel>>();
  readonly options = input<VerificationChannelOption[]>(CHANNEL_OPTIONS);
}
