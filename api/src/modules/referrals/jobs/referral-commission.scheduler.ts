import { Injectable } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { observeScheduledTask } from '@/shared/observability/scheduled-task-telemetry';
import { ReferralCommissionService } from '../application/referral-commission.service';

/**
 * Writes the commissions of the payments confirmed or refunded since the last run. It runs even
 * with the program off: what was paid while it was on is still owed, and refunds still apply.
 */
@Injectable()
export class ReferralCommissionScheduler {
  constructor(private readonly commissions: ReferralCommissionService) {}

  @Cron(CronExpression.EVERY_MINUTE, { waitForCompletion: true })
  async run(): Promise<void> {
    await observeScheduledTask('referrals.commissions', () =>
      this.commissions.processPending(),
    );
  }
}
