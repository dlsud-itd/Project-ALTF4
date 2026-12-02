import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NotificationType } from '@prisma/client';
import {
  isValidPhMobile,
  maskPhoneNumber,
  normalizePhMobile,
} from '../../common/phone-number.util';

export interface SmsNotificationInput {
  to: string | null | undefined;
  type: NotificationType;
  title: string;
  message: string;
}

const DEFAULT_SMS_API_URL =
  'https://api.gateway.smsphilippines.com/sms-broadcast/';
const DEFAULT_SMS_SENDER_NAMES_URL =
  'https://api.gateway.smsphilippines.com/sender-name/sender-names?status=approved';
const SMS_MAX_CHARS = 160;
const DEFAULT_SMS_TIMEOUT_MS = 15_000;

@Injectable()
export class SmsChannelService {
  private readonly logger = new Logger(SmsChannelService.name);
  private readonly enabled: boolean;
  private readonly apiUrl: string;
  private readonly senderNamesUrl: string;
  private readonly apiKey: string;
  private readonly configuredSenderName: string | null;
  private resolvedSenderName: string | null = null;
  private pendingSenderResolution: Promise<string | null> | null = null;
  private readonly timeoutMs: number;

  constructor(private readonly configService: ConfigService) {
    const rawEnabled = this.configService.get<string>('SMS_ENABLED');
    const apiUrl =
      this.configService.get<string>('SMS_API_URL')?.trim() ||
      DEFAULT_SMS_API_URL;
    const senderNamesUrl =
      this.configService.get<string>('SMS_SENDER_NAMES_URL')?.trim() ||
      DEFAULT_SMS_SENDER_NAMES_URL;
    const apiKey = this.configService.get<string>('SMS_API_KEY')?.trim() ?? '';
    const rawSenderName =
      this.configService.get<string>('SMS_SENDER_NAME')?.trim() ?? '';
    const senderName =
      rawSenderName && !rawSenderName.startsWith('replace-with')
        ? rawSenderName
        : null;
    const parsedTimeout = Number(
      this.configService.get<string>('SMS_TIMEOUT_MS'),
    );

    this.apiUrl = apiUrl;
    this.senderNamesUrl = senderNamesUrl;
    this.apiKey = apiKey;
    this.configuredSenderName = senderName;
    this.resolvedSenderName = senderName;
    this.timeoutMs =
      Number.isFinite(parsedTimeout) && parsedTimeout > 0
        ? parsedTimeout
        : DEFAULT_SMS_TIMEOUT_MS;

    const explicitlyDisabled = rawEnabled?.toLowerCase() === 'false';
    const explicitlyEnabled = rawEnabled?.toLowerCase() === 'true';

    if (explicitlyDisabled || (!explicitlyEnabled && !apiKey)) {
      this.enabled = false;
      this.logger.log(
        'SMS notifications disabled (set SMS_ENABLED=true and SMS_API_KEY to enable).',
      );
      return;
    }

    if (!apiKey) {
      this.enabled = false;
      this.logger.warn(
        'SMS notifications disabled — SMS_ENABLED=true but SMS_API_KEY is missing.',
      );
      return;
    }

    this.enabled = true;
  }

  isEnabled(): boolean {
    return this.enabled && Boolean(this.apiKey);
  }

  async send(input: SmsNotificationInput): Promise<boolean> {
    if (!this.isEnabled()) {
      return false;
    }

    if (!isValidPhMobile(input.to)) {
      this.logger.debug(
        `Skipping SMS (${input.type}): invalid or placeholder recipient phone number.`,
      );
      return false;
    }

    const senderName = await this.resolveSenderName();
    if (!senderName) {
      this.logger.warn(
        `Skipping SMS (${input.type}): no approved default sender name found on SMS Philippines.`,
      );
      return false;
    }

    const recipient = normalizePhMobile(input.to) as string;
    const formattedMessage = this.formatSmsMessage(input.title, input.message);

    try {
      const response = await fetch(this.apiUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          mobiles: recipient,
          message: formattedMessage,
          sender_name: senderName,
        }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });

      const responseText = await response.text().catch(() => '');
      let parsedBody: {
        success?: boolean;
        error?: { code?: string; message?: string } | null;
      } | null = null;
      if (responseText) {
        try {
          parsedBody = JSON.parse(responseText) as {
            success?: boolean;
            error?: { code?: string; message?: string } | null;
          };
        } catch {
          parsedBody = null;
        }
      }

      if (!response.ok || parsedBody?.success === false) {
        const errorSummary = parsedBody?.error
          ? `${parsedBody.error.code ?? 'ERROR'}: ${parsedBody.error.message ?? responseText}`
          : responseText;
        this.logger.warn(
          `SMS Philippines returned HTTP ${response.status} for ${input.type} (${maskPhoneNumber(recipient)}): ${errorSummary.slice(0, 200)}`,
        );
        return false;
      }

      return true;
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `SMS delivery failed (${input.type}) for ${maskPhoneNumber(recipient)}: ${reason}`,
      );
      return false;
    }
  }

  private async resolveSenderName(): Promise<string | null> {
    if (this.resolvedSenderName) {
      return this.resolvedSenderName;
    }
    if (this.pendingSenderResolution) {
      return this.pendingSenderResolution;
    }

    this.pendingSenderResolution = this.fetchDefaultSenderName();
    try {
      const resolved = await this.pendingSenderResolution;
      if (resolved) {
        this.resolvedSenderName = resolved;
      }
      return resolved;
    } finally {
      this.pendingSenderResolution = null;
    }
  }

  private async fetchDefaultSenderName(): Promise<string | null> {
    try {
      const response = await fetch(this.senderNamesUrl, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
        },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!response.ok) {
        this.logger.warn(
          `Failed to resolve default SMS sender name (HTTP ${response.status}).`,
        );
        return null;
      }

      const body = (await response.json()) as {
        data?: {
          sender_name?: string;
          status?: string;
          is_default?: boolean;
        }[];
      };
      const approved = (body.data ?? []).filter(
        (item) =>
          item.status === 'approved' &&
          typeof item.sender_name === 'string' &&
          item.sender_name.trim().length > 0,
      );
      const preferred =
        approved.find((item) => item.is_default) ?? approved[0] ?? null;
      if (!preferred?.sender_name) {
        return this.configuredSenderName;
      }
      return preferred.sender_name.trim();
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Failed to resolve default SMS sender name: ${reason}`);
      return null;
    }
  }

  private formatSmsMessage(title: string, message: string): string {
    // Strip braces so SMS Philippines never parses text as unresolved placeholders.
    const raw = `ClinicQueue: ${title} - ${message}`
      .replace(/[{}]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (raw.length <= SMS_MAX_CHARS) {
      return raw;
    }
    return `${raw.slice(0, SMS_MAX_CHARS - 3)}...`;
  }
}
