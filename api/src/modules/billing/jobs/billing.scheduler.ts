import { Injectable, OnApplicationBootstrap, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { withCronCheckIn } from '@/shared/observability/sentry-cron-checkin';
import { BillingService } from '../application/billing.service';
import { WooviPaymentsService } from '../application/woovi-payments.service';

@Injectable()
export class BillingScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(BillingScheduler.name);
  constructor(
    private readonly billing: BillingService,
    private readonly woovi: WooviPaymentsService,
    private readonly config: ConfigService,
  ) {}
  async onApplicationBootstrap() {
    await this.reconcile();
  }
  @Cron('0 * * * *', { waitForCompletion: true })
  async reconcile() {
    // Heartbeat for the whole hourly run: Sentry alerts when it stops arriving (worker down or stuck).
    await withCronCheckIn(
      this.config.get<string>('SENTRY_CRON_MONITOR_SLUG') || undefined,
      () => this.runReconcile(),
    );
  }

  private async runReconcile() {
    try {
      await this.billing.reconcile();
    } catch (error: unknown) {
      this.logger.error({ event: 'billing_reconcile_failed', error });
    }
    // Pix payments whose webhook never arrived: Woovi is asked directly. Independent of Stripe's run.
    try {
      await this.woovi.reconcilePending();
    } catch (error: unknown) {
      this.logger.error({ event: 'woovi_reconcile_job_failed', error });
    }
  }
}
