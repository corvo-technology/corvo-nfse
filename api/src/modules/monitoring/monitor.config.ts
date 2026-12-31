import type { ConfigService } from '@nestjs/config';
import type { MonitorConfig } from './monitor.types';

function emailList(raw: string | undefined): string[] {
  return [
    ...new Set(
      (raw ?? '')
        .split(',')
        .map((email) => email.trim().toLowerCase())
        .filter(Boolean),
    ),
  ];
}

const DEFAULT_APP_URL = 'https://www.corvo.tech/app';

/** Reads the MONITOR_* variables (already validated and defaulted by the env schema). */
export function readMonitorConfig(config: ConfigService): MonitorConfig {
  const number = (key: string, fallback: number): number =>
    config.get<number>(key) ?? fallback;
  const providers = (config.get<string>('PAYMENT_ALLOWED_PROVIDERS') ?? '')
    .split(',')
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean);
  const cloud = (config.get<string>('DEPLOYMENT_MODE') ?? 'cloud') === 'cloud';
  const billingEnabled = cloud && providers.length > 0;
  return {
    enabled: config.get<boolean>('MONITOR_ENABLED') ?? false,
    alertEmails: emailList(config.get<string>('MONITOR_ALERT_EMAILS')),
    repeatHours: number('MONITOR_REPEAT_HOURS', 0),
    pixPendingMinutes: number('MONITOR_PIX_PENDING_MINUTES', 60),
    stuckInvoiceMinutes: number('MONITOR_STUCK_INVOICE_MINUTES', 60),
    queueStaleMinutes: number('MONITOR_QUEUE_STALE_MINUTES', 30),
    rejectionRatePercent: number('MONITOR_REJECTION_RATE_PERCENT', 30),
    rejectionMinInvoices: number('MONITOR_REJECTION_MIN_INVOICES', 5),
    certExpiryDays: number('MONITOR_CERT_EXPIRY_DAYS', 15),
    fairUseNotes: number('MONITOR_FAIR_USE_NOTES', 10_000),
    billingEnabled,
    cloud,
    pixEnabled: billingEnabled && providers.includes('woovi'),
    appUrl: (config.get<string>('APP_URL') ?? DEFAULT_APP_URL).replace(
      /\/+$/,
      '',
    ),
  };
}
