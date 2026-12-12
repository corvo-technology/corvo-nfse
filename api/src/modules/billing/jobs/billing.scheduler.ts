import { Injectable, OnApplicationBootstrap, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { BillingService } from '../application/billing.service';
import { WooviPaymentsService } from '../application/woovi-payments.service';

@Injectable()
export class BillingScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(BillingScheduler.name);
  constructor(
    private readonly billing: BillingService,
    private readonly woovi: WooviPaymentsService,
  ) {}
  async onApplicationBootstrap() {
    await this.reconcile();
  }
  @Cron('0 * * * *', { waitForCompletion: true })
  async reconcile() {
    try {
      await this.billing.reconcile();
    } catch (error: unknown) {
      this.logger.error({ event: 'billing_reconcile_failed', error });
    }
  }
  /** Pix payments whose webhook never arrived: Woovi is asked directly, every 10 minutes. */
  @Cron('*/10 * * * *', { waitForCompletion: true })
  async reconcileWoovi() {
    try {
      await this.woovi.reconcilePending();
    } catch (error: unknown) {
      this.logger.error({ event: 'woovi_reconcile_job_failed', error });
    }
  }
}
