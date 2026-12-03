import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NotificationType } from '@prisma/client';
import * as nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';

export interface EmailNotificationInput {
  to: string;
  recipientName: string;
  type: NotificationType;
  title: string;
  message: string;
}

type EmailProvider = 'resend' | 'brevo' | 'smtp';

const RESEND_API_URL = 'https://api.resend.com/emails';
const BREVO_API_URL = 'https://api.brevo.com/v3/smtp/email';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

@Injectable()
export class EmailChannelService {
  private readonly logger = new Logger(EmailChannelService.name);
  private readonly enabled: boolean;
  private readonly provider: EmailProvider | null;
  private readonly apiKey: string;
  private readonly fromAddress: string;
  private readonly fromName: string;
  private readonly transporter: Transporter | null;

  constructor(private readonly configService: ConfigService) {
    const rawProvider =
      this.configService.get<string>('EMAIL_PROVIDER')?.trim().toLowerCase() ||
      '';
    const resendApiKey =
      this.configService.get<string>('RESEND_API_KEY')?.trim() || '';
    const brevoApiKey =
      this.configService.get<string>('BREVO_API_KEY')?.trim() || '';

    const rawSmtpEnabled = this.configService.get<string>('SMTP_ENABLED');
    const host = this.configService.get<string>('SMTP_HOST')?.trim() ?? '';
    const portRaw =
      this.configService.get<string>('SMTP_PORT')?.trim() ?? '587';
    const user = this.configService.get<string>('SMTP_USER')?.trim() ?? '';
    const pass = this.configService.get<string>('SMTP_PASS')?.trim() ?? '';

    const fromEmail =
      this.configService.get<string>('EMAIL_FROM')?.trim() ||
      this.configService.get<string>('RESEND_FROM_EMAIL')?.trim() ||
      this.configService.get<string>('SMTP_FROM_EMAIL')?.trim() ||
      user;
    const fromName =
      this.configService.get<string>('EMAIL_FROM_NAME')?.trim() ||
      this.configService.get<string>('SMTP_FROM_NAME')?.trim() ||
      'DLSU-D ClinicQueue';

    this.fromAddress = fromEmail;
    this.fromName = fromName;

    const chosenProvider: EmailProvider | null =
      rawProvider === 'resend' || rawProvider === 'brevo' || rawProvider === 'smtp'
        ? rawProvider
        : resendApiKey
          ? 'resend'
          : brevoApiKey
            ? 'brevo'
            : rawSmtpEnabled?.toLowerCase() !== 'false' && host && user && pass
              ? 'smtp'
              : null;

    if (!chosenProvider) {
      this.enabled = false;
      this.provider = null;
      this.apiKey = '';
      this.transporter = null;
      this.logger.error(
        'Email delivery disabled — set EMAIL_PROVIDER (resend | brevo | smtp) and its credentials (RESEND_API_KEY or BREVO_API_KEY, plus EMAIL_FROM).',
      );
      return;
    }

    if (!fromEmail) {
      this.enabled = false;
      this.provider = null;
      this.apiKey = '';
      this.transporter = null;
      this.logger.error(
        'Email delivery disabled — missing EMAIL_FROM (or SMTP_FROM_EMAIL).',
      );
      return;
    }

    if (chosenProvider === 'resend') {
      if (!resendApiKey) {
        this.enabled = false;
        this.provider = null;
        this.apiKey = '';
        this.transporter = null;
        this.logger.error(
          'Email delivery disabled — EMAIL_PROVIDER=resend requires RESEND_API_KEY.',
        );
        return;
      }
      this.enabled = true;
      this.provider = 'resend';
      this.apiKey = resendApiKey;
      this.transporter = null;
      return;
    }

    if (chosenProvider === 'brevo') {
      if (!brevoApiKey) {
        this.enabled = false;
        this.provider = null;
        this.apiKey = '';
        this.transporter = null;
        this.logger.error(
          'Email delivery disabled — EMAIL_PROVIDER=brevo requires BREVO_API_KEY.',
        );
        return;
      }
      this.enabled = true;
      this.provider = 'brevo';
      this.apiKey = brevoApiKey;
      this.transporter = null;
      return;
    }

    if (rawSmtpEnabled?.toLowerCase() === 'false' || !host || !user || !pass) {
      this.enabled = false;
      this.provider = null;
      this.apiKey = '';
      this.transporter = null;
      this.logger.error(
        'Email delivery disabled — missing SMTP_HOST, SMTP_USER, or SMTP_PASS.',
      );
      return;
    }

    const port = Number.parseInt(portRaw, 10);
    const resolvedPort = Number.isFinite(port) && port > 0 ? port : 587;

    this.enabled = true;
    this.provider = 'smtp';
    this.apiKey = '';
    this.transporter = nodemailer.createTransport({
      host,
      port: resolvedPort,
      secure: resolvedPort === 465,
      pool: true,
      connectionTimeout: 8000,
      greetingTimeout: 8000,
      auth: { user, pass },
    });
  }

  isEnabled(): boolean {
    return this.enabled && this.provider !== null;
  }

  async send(input: EmailNotificationInput): Promise<boolean> {
    if (!this.isEnabled() || !this.provider) {
      return false;
    }

    const recipient = input.to.trim();
    if (!recipient) {
      return false;
    }

    const subject = `[ClinicQueue] ${input.title}`;
    const text = this.buildTextBody(input);
    const html = this.buildHtmlBody(input);

    try {
      if (this.provider === 'resend') {
        return await this.sendViaResend(recipient, subject, text, html);
      }
      if (this.provider === 'brevo') {
        return await this.sendViaBrevo(
          recipient,
          input.recipientName,
          subject,
          text,
          html,
        );
      }
      if (!this.transporter) {
        return false;
      }
      await this.transporter.sendMail({
        from: `"${this.fromName}" <${this.fromAddress}>`,
        to: recipient,
        subject,
        text,
        html,
      });
      return true;
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `Failed to send email (${input.type}) via ${this.provider} to ${recipient}: ${reason}`,
      );
      return false;
    }
  }

  private async sendViaResend(
    recipient: string,
    subject: string,
    text: string,
    html: string,
  ): Promise<boolean> {
    const response = await fetch(RESEND_API_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: `${this.fromName} <${this.fromAddress}>`,
        to: [recipient],
        subject,
        text,
        html,
      }),
    });

    if (!response.ok) {
      const body = await response.text().catch(() => '');
      this.logger.warn(
        `Resend API failed (${response.status}): ${body.slice(0, 300)}`,
      );
      return false;
    }
    return true;
  }

  private async sendViaBrevo(
    recipient: string,
    recipientName: string,
    subject: string,
    text: string,
    html: string,
  ): Promise<boolean> {
    const response = await fetch(BREVO_API_URL, {
      method: 'POST',
      headers: {
        'api-key': this.apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        sender: { name: this.fromName, email: this.fromAddress },
        to: [{ email: recipient, name: recipientName }],
        subject,
        textContent: text,
        htmlContent: html,
      }),
    });

    if (!response.ok) {
      const body = await response.text().catch(() => '');
      this.logger.warn(
        `Brevo API failed (${response.status}): ${body.slice(0, 300)}`,
      );
      return false;
    }
    return true;
  }

  private buildTextBody(input: EmailNotificationInput): string {
    return [
      `Hello ${input.recipientName},`,
      '',
      input.message,
      '',
      'DLSU-D ClinicQueue Automated Notification',
    ].join('\n');
  }

  private buildHtmlBody(input: EmailNotificationInput): string {
    const safeTitle = escapeHtml(input.title);
    const safeName = escapeHtml(input.recipientName);
    const safeMessage = escapeHtml(input.message).replace(
      /\b(\d{6})\b/g,
      '<strong style="font-weight:700;color:#075a5b;letter-spacing:0.08em;">$1</strong>',
    );
    return `
      <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;">
        <h2 style="margin:0 0 12px;color:#075a5b;font-size:18px;">${safeTitle}</h2>
        <p style="margin:0 0 12px;color:#334155;font-size:14px;">Hello ${safeName},</p>
        <p style="margin:0 0 16px;color:#1e293b;font-size:15px;line-height:1.5;">${safeMessage}</p>
        <hr style="border:none;border-top:1px solid #e2e8f0;margin:16px 0;" />
        <p style="margin:0;color:#64748b;font-size:12px;">DLSU-D ClinicQueue Automated Notification</p>
      </div>
    `;
  }
}
