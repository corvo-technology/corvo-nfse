import * as Sentry from '@sentry/nestjs';

type CheckInOptions = {
  /** Crontab of the job, in UTC. */
  schedule: string;
  /** Minutes a check-in may be late before Sentry reports it as missed. */
  checkinMarginMinutes: number;
  /** Minutes a run may take before Sentry reports it as failed. */
  maxRuntimeMinutes: number;
};

export const HOURLY_CRON_CHECKIN: CheckInOptions = {
  schedule: '0 * * * *',
  checkinMarginMinutes: 10,
  maxRuntimeMinutes: 30,
};

/**
 * Sends a Sentry Cron Monitor check-in around a scheduled job: in_progress, then ok, or error when
 * the job throws (the error is rethrown). Sentry creates the monitor on the first check-in and alerts
 * when the check-in stops arriving, which is how a dead or stuck worker is noticed.
 *
 * Without a slug (SENTRY_CRON_MONITOR_SLUG empty) or without an initialised Sentry client (no DSN),
 * the job just runs.
 */
export async function withCronCheckIn<T>(
  slug: string | undefined,
  operation: () => Promise<T>,
  options: CheckInOptions = HOURLY_CRON_CHECKIN,
): Promise<T> {
  if (!slug || !Sentry.getClient()) return operation();
  return Sentry.withMonitor(slug, operation, {
    schedule: { type: 'crontab', value: options.schedule },
    checkinMargin: options.checkinMarginMinutes,
    maxRuntime: options.maxRuntimeMinutes,
    timezone: 'UTC',
  });
}
