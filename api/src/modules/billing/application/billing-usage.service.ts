import { Injectable, Optional } from '@nestjs/common';
import { ApplicationEventBus } from '@/shared/events/application-event-bus';
import { accountNotice } from '@/shared/events/account-notice.events';

import type { DocumentRef } from '@/modules/fiscal-core/domain/document-type';
import {
  BillingRepository,
  SHARED_PERIOD_SLUG,
  type CurrentBilling,
  type PlanSharing,
} from '../domain/billing.repository';
import { BillingPeriod, BillingRuleError } from '../domain/billing-period';
import { hasPaidAccess } from '../domain/billing-policy';

/** What a workspace without a monthly limit shows as its allowance, like the company limit. */
export const NO_NOTE_LIMIT = 999999;

/** A shared workspace's reservation: its own usage row and the payer's plan period (null = avulso). */
export type SharedFunding = { periodId: string; payerPeriodId: string | null };
export type ReservationFunding = string | null | SharedFunding;

/** The part of a shared workspace's status that has no equivalent in an ordinary one. */
export type SharedStatus = {
  payerTenantId: string;
  monthlyLimit: number | null;
  /** Whether the payer can fund one more note. Never says how many. */
  available: boolean;
  limitReached: boolean;
  /** The payer's plan lapsed. */
  lapsed: boolean;
};

@Injectable()
export class BillingUsageService {
  constructor(
    private readonly repository: BillingRepository,
    @Optional() private readonly eventBus?: ApplicationEventBus,
  ) {}
  private isBlocked(
    current: Awaited<ReturnType<BillingRepository['current']>>,
  ) {
    return (
      !current.plan.active ||
      (current.plan.slug !== 'free' &&
        !hasPaidAccess(
          current.billing?.stripeStatus ?? null,
          current.billing?.paidUntil ?? null,
        ))
    );
  }
  async status(tenantId: string) {
    return this.repository.locked(tenantId, async () => {
      const current = await this.repository.current(tenantId);
      const dailyUsage = await this.repository.dailyUsage(tenantId);
      if (current.sharing)
        return this.sharedStatus(current, current.sharing, dailyUsage);
      return {
        ...current,
        blocked: this.isBlocked(current),
        dailyUsage,
        avulsoBalance: await this.repository.avulsoBalance(tenantId),
        ...new BillingPeriod(current.period).summary,
        shared: undefined as SharedStatus | undefined,
      };
    });
  }
  /**
   * A shared workspace sees its own limit and use only. Every reader of `status` gets this view, so
   * the payer's quota, balance and payment data cannot leak through one of them.
   */
  private sharedStatus(
    current: CurrentBilling,
    sharing: PlanSharing,
    dailyUsage: number,
  ) {
    const lapsed = this.isBlocked(current);
    const available =
      sharing.payerAvulsoBalance > 0 ||
      (!lapsed &&
        new BillingPeriod(sharing.payerPeriod).summary.included_remaining > 0);
    const used = current.period.authorized + current.period.reserved;
    const limit = sharing.monthlyLimit ?? NO_NOTE_LIMIT;
    const limitReached = used >= limit;
    return {
      plan: current.plan,
      billing: null,
      period: { ...current.period, included: limit },
      sharing: undefined,
      blocked: lapsed && sharing.payerAvulsoBalance <= 0,
      dailyUsage,
      avulsoBalance: 0,
      included_remaining: available && !limitReached ? limit - used : 0,
      hard_limit: limit,
      shared: {
        payerTenantId: sharing.payerTenantId,
        monthlyLimit: sharing.monthlyLimit,
        available,
        limitReached,
        lapsed,
      } as SharedStatus | undefined,
    };
  }
  /**
   * Reserves one note. The plan quota is spent first; when it is exhausted (or
   * the plan lapsed) the avulso balance pays instead. Returns the period id
   * when the plan paid, or null when the avulso balance did. A shared workspace
   * checks its own limit and then spends the payer's, returning both sides.
   */
  async reserve(tenantId: string): Promise<ReservationFunding> {
    return this.repository.locked(tenantId, async () => {
      const current = await this.repository.current(tenantId);
      return current.sharing
        ? this.reserveShared(tenantId, current, current.sharing)
        : this.reserveOwn(tenantId, current);
    });
  }
  private async reserveOwn(
    tenantId: string,
    current: CurrentBilling,
  ): Promise<string | null> {
    const period = new BillingPeriod(current.period);
    try {
      period.reserve(
        this.isBlocked(current),
        current.plan.dailyLimit,
        current.plan.dailyLimit === null
          ? 0
          : await this.repository.dailyUsage(tenantId),
      );
    } catch (error) {
      const code = error instanceof BillingRuleError ? error.code : null;
      if (
        (code === 'plan_blocked' || code === 'monthly_limit_exceeded') &&
        (await this.repository.avulsoBalance(tenantId)) > 0
      )
        return null;
      // Out of notes: tell the admins (once a day), then fail the emission as before.
      if (code === 'plan_blocked' || code === 'monthly_limit_exceeded')
        this.eventBus?.publishBestEffort(
          accountNotice(tenantId, { kind: 'credits-exhausted' }),
        );
      throw error;
    }
    await this.repository.savePeriod(period.state, tenantId);
    return period.state.id;
  }
  private async reserveShared(
    tenantId: string,
    current: CurrentBilling,
    sharing: PlanSharing,
  ): Promise<SharedFunding> {
    const own = current.period;
    const limit = sharing.monthlyLimit;
    const used = own.authorized + own.reserved;
    const limitReached = () =>
      this.eventBus?.publishBestEffort(
        accountNotice(sharing.payerTenantId, {
          kind: 'workspace-limit-reached',
          sharedTenantId: tenantId,
          workspaceName: sharing.workspaceName,
          periodStart: own.periodStart,
          periodEnd: sharing.payerPeriod.periodEnd,
        }),
      );
    if (limit !== null && used >= limit) {
      limitReached();
      throw new BillingRuleError(
        'workspace_limit_reached',
        'This workspace reached its monthly limit of notes',
      );
    }
    // The daily limit is the payer's plan rule, counted on this workspace's notes.
    if (
      current.plan.dailyLimit !== null &&
      (await this.repository.dailyUsage(tenantId)) >= current.plan.dailyLimit
    )
      throw new BillingRuleError(
        'daily_limit_exceeded',
        'Daily processing limit reached',
      );
    const payerPeriodId = await this.repository.asPayer(
      tenantId,
      async (payerId) =>
        this.reserveOwn(payerId, await this.repository.current(payerId)),
    );
    own.reserved += 1;
    await this.repository.savePeriod(own, tenantId);
    if (limit !== null && used + 1 >= limit) limitReached();
    return { periodId: own.id, payerPeriodId };
  }
  /** Second half of a shared reservation, once the workspace's ledger row exists. */
  recordPayer(
    tenantId: string,
    reservationId: string,
    funding: SharedFunding,
    amount: number,
    documentType: string,
  ): Promise<void> {
    return this.repository.recordPayer({
      tenantId,
      reservationId,
      payerPeriodId: funding.payerPeriodId,
      amount,
      documentType,
    });
  }
  async settle(
    invoiceId: string,
    tenantId: string,
    status: string,
  ): Promise<void> {
    if (!['authorized', 'rejected', 'failed', 'cancelled'].includes(status))
      return;
    const periodId = await this.repository.reservedPeriod(invoiceId, tenantId);
    await this.settlePeriod(
      periodId,
      { type: 'nfse', id: invoiceId, tenantId, environment: 'live' },
      status === 'authorized',
    );
  }

  /** Same as `settle` for any fiscal document: an NF-e that ends `denied` or `discarded` also gives the note back. */
  async settleDocument(ref: DocumentRef, status: string): Promise<void> {
    if (ref.type === 'nfse') return this.settle(ref.id, ref.tenantId, status);
    if (!['authorized', 'rejected', 'denied', 'discarded'].includes(status))
      return;
    const periodId = await this.repository.reservedPeriodFor(ref);
    await this.settlePeriod(periodId, ref, status === 'authorized');
  }

  private async settlePeriod(
    periodId: string | null,
    ref: DocumentRef,
    authorized: boolean,
  ): Promise<void> {
    if (!periodId) return;
    const { tenantId } = ref;
    const state = await this.repository.period(periodId, tenantId);
    if (!state)
      throw new BillingRuleError(
        'usage_period_missing',
        'Usage period missing',
        'not_found',
      );
    const period = new BillingPeriod(state);
    period.settle(authorized);
    await this.repository.savePeriod(period.state, tenantId);
    if (state.planSlug === SHARED_PERIOD_SLUG)
      await this.settlePayer(ref, authorized);
  }

  /** The payer's side goes back to exactly the period or the avulso debit that paid. */
  private async settlePayer(
    ref: DocumentRef,
    authorized: boolean,
  ): Promise<void> {
    const paid = await this.repository.payerReservation(ref);
    if (!paid) return;
    await this.repository.asPayer(ref.tenantId, async (payerId) => {
      if (paid.paidPeriodId)
        await this.settlePeriod(
          paid.paidPeriodId,
          { ...ref, tenantId: payerId },
          authorized,
        );
      else if (paid.paidTransactionId && !authorized)
        await this.repository.refundPayerDebit(payerId, paid.paidTransactionId);
    });
  }
}
