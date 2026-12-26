import { Injectable, Logger } from '@nestjs/common';
import { addUtcMonths } from '@/modules/billing/domain/billing-policy';
import { commissionOf, reversedCents } from '../domain/commission';
import {
  ReferralRepository,
  type FlaggedPayment,
} from '../domain/referral.repository';
import { ReferralRulesService } from './referral-rules.service';

/** One monthly charge can be confirmed twice under two references; real cycles are a month apart. */
const SAME_CYCLE_DAYS = 20;

/**
 * Turns confirmed and refunded payments into commissions. A payment is flagged (`referral_sync`)
 * in the statement that confirms or refunds it, and stays flagged until its commission is written
 * here in one transaction: a crash or an error only delays it. Running it again changes nothing.
 */
@Injectable()
export class ReferralCommissionService {
  private readonly logger = new Logger(ReferralCommissionService.name);

  constructor(
    private readonly repository: ReferralRepository,
    private readonly rules: ReferralRulesService,
  ) {}

  async processPending(limit = 500): Promise<number> {
    const flagged = await this.repository.write(() =>
      this.repository.flaggedPayments(limit),
    );
    let done = 0;
    for (const id of flagged) {
      try {
        if (await this.process(id)) done += 1;
      } catch (error) {
        // Stays flagged: the next run tries again. The others are not held back.
        this.logger.error({
          event: 'referral_commission_failed',
          paymentId: id,
          reason: error instanceof Error ? error.message : 'unknown',
        });
      }
    }
    return done;
  }

  /** False when there was nothing to do (already done, or another process holds it). */
  process(paymentId: string): Promise<boolean> {
    return this.repository.write(async () => {
      const payment = await this.repository.lockFlaggedPayment(paymentId);
      if (!payment) return false;
      await this.apply(payment);
      await this.repository.clearPaymentFlag(payment.id);
      return true;
    });
  }

  private async apply(payment: FlaggedPayment): Promise<void> {
    const { paidAt, paidCents } = payment;
    if (!paidAt || (await this.applyRefund(payment))) return;

    // The referred person is whoever owns the workspace that paid, not whoever clicked "pay".
    const owner = await this.repository.ownerOfWorkspace(payment.tenantId);
    // A workspace that is gone has nobody to earn from: the flag is cleared all the same.
    if (!owner) return;
    const referral = await this.repository.lockReferralOf(owner);
    // A payment of zero is not a payment: it neither earns nor uses up anything.
    if (!referral || paidCents <= 0) return;
    await this.repository.lockPerson(referral.referrerUserId);

    // The rules of the day it was paid, however late the commission is written.
    const rules = payment.rules ?? this.rules.current();
    const firstPaymentAt =
      referral.firstPaymentAt && referral.firstPaymentAt < paidAt
        ? referral.firstPaymentAt
        : paidAt;
    const firstPlan =
      payment.kind === 'plan' &&
      (referral.firstPlanPaymentId === null ||
        referral.firstPlanPaymentId === payment.id);
    await this.repository.saveMilestones(
      referral.id,
      firstPaymentAt,
      firstPlan ? payment.id : null,
    );

    if (
      !payment.eligible ||
      paidAt >= addUtcMonths(firstPaymentAt, rules.commissionMonths)
    )
      return;
    const commission = commissionOf(
      { baseCents: paidCents, kind: payment.kind, cycle: payment.cycle },
      firstPlan,
      {
        firstPercent: rules.firstPaymentPercent,
        recurringPercent: rules.recurringPercent,
      },
    );
    if (commission.amountCents <= 0) return;
    // The lock on the referral row serializes the two confirmations of one cycle.
    if (await this.repository.cycleAlreadyEarned(payment.id, SAME_CYCLE_DAYS)) {
      this.logger.warn({
        event: 'referral_commission_same_cycle',
        paymentId: payment.id,
      });
      return;
    }
    await this.repository.createCommission({
      ...commission,
      referral,
      paymentId: payment.id,
      baseCents: paidCents,
      reversedCents: reversedCents(
        commission.amountCents,
        paidCents,
        payment.refundedCents,
      ),
      paidAt,
      availableAt: new Date(paidAt.getTime() + rules.holdDays * 86_400_000),
    });
  }

  /** True when the commission already exists: only what was refunded can change it. */
  private async applyRefund(payment: FlaggedPayment): Promise<boolean> {
    const existing = await this.repository.commissionOfPayment(payment.id);
    if (!existing) return false;
    await this.repository.lockPerson(existing.referrerUserId);
    await this.repository.setReversed(
      existing.id,
      reversedCents(
        existing.amountCents,
        payment.paidCents,
        payment.refundedCents,
      ),
    );
    return true;
  }
}
