import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { observeScheduledTask } from '@/shared/observability/scheduled-task-telemetry';
import {
  OUTBOX_RETENTION,
  type IOutboxRetention,
} from '../domain/outbox-retention';
import {
  TEST_INVOICE_RETENTION,
  type ITestInvoiceRetention,
} from '../domain/test-invoice-retention';

/**
 * Daily 04:00 (São Paulo) purge of finished outbox messages (typeorm-outbox-retention.ts) old notice content (infra/retention/notice-retention.ts) and old test-environment invoices (typeorm-test-invoice-retention.ts).
 * A dry run (only counts and logs) unless DATA_RETENTION_ENABLED=true, except the 12 months of the
 * on-premises setup requests (infra/retention/implementation-request-retention.ts). Worker only.
 */
@Injectable()
export class OutboxRetentionScheduler {
  constructor(
    @Inject(OUTBOX_RETENTION) private readonly retention: IOutboxRetention,
    @Inject(TEST_INVOICE_RETENTION)
    private readonly testInvoices: ITestInvoiceRetention,
    private readonly config: ConfigService,
  ) {}

  @Cron('0 4 * * *', {
    name: 'outbox-retention',
    timeZone: 'America/Sao_Paulo',
    waitForCompletion: true,
  })
  async handle(): Promise<void> {
    await observeScheduledTask('outbox.retention', () => this.run());
  }

  async run(now = new Date()): Promise<void> {
    const enabled = this.config.get<boolean>('DATA_RETENTION_ENABLED') === true;
    await this.retention.purge(enabled, now);
    // Test (homologação) invoices older than TEST_INVOICE_RETENTION_DAYS, with their files; same dry run switch.
    await this.testInvoices.purge(
      enabled,
      now,
      this.config.get<number>('TEST_INVOICE_RETENTION_DAYS') ?? 30,
    );
  }
}
