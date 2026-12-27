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
import {
  BillingPeriod,
  BillingRuleError,
  PRODUCT_LIMIT_MESSAGE,
  type BillingPeriodState,
} from '../domain/billing-period';
import { hasPaidAccess, NO_NOTE_LIMIT } from '../domain/billing-policy';
import type { NoteBucket } from '@/modules/credits/domain/credit-transaction';

export { NO_NOTE_LIMIT };

/** A product note (NF-e, NFC-e): paid by the period quota or by a pack, counted in that period. */
export type ProductFunding = { bucket: NoteBucket; productPeriodId: string };
/**
 * A shared workspace's reservation: its own usage row and the payer's side, which is the payer's
 * plan period (service notes; null = avulso) or a product funding.
 */
export type SharedFunding = {
  periodId: string;
  payerPeriodId: string | null;
  product?: ProductFunding;
};
export type ReservationFunding = string | null | ProductFunding | SharedFunding;

/** One type of note in the current period. */
export type NoteQuota = {
  /** Plan quota of the period; null when there is no limit. */
  included: number | null;
  used: number;
  reserved: number;
  /** Quota notes still free; null when there is no limit. Avulsos and packs are apart. */
  remaining: number | null;
  unlimited: boolean;
};

/** The part of a shared workspace's status that has no equivalent in an ordinary one. */
export type SharedStatus = {
  payerTenantId: string;
  monthlyLimit: number | null;
  /** Whether the payer can fund one more service note. Never says how many. */
  available: boolean;
  /** Same for one more NF-e or NFC-e. */
  productsAvailable: boolean;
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
        return this.sharedStatus(
          tenantId,
          current,
          current.sharing,
          dailyUsage,
        );
      return this.ownStatus(tenantId, current, dailyUsage);
    });
  }
  private async ownStatus(
    tenantId: string,
    current: CurrentBilling,
    dailyUsage: number,
  ) {
    const blocked = this.isBlocked(current);
    const stored = current.period;
    const unlimited = !blocked && !!stored.unlimited;
    // A lapsed plan has no unlimited: its numbers are the ones of the stored period.
    const period: BillingPeriodState = {
      ...stored,
      unlimited,
      included: unlimited ? NO_NOTE_LIMIT : stored.included,
    };
    const summary = new BillingPeriod(period).summary;
    const products = await this.repository.productUsage(tenantId, stored.id);
    const productIncluded = stored.productIncluded ?? 0;
    return {
      ...current,
      period,
      blocked,
      dailyUsage,
      avulsoBalance: await this.repository.avulsoBalance(tenantId),
      ...summary,
      unlimited,
      services: this.quota(
        unlimited ? null : stored.included,
        stored.authorized,
        stored.reserved,
        blocked,
      ),
      products: this.quota(
        unlimited ? null : productIncluded,
        products.authorized,
        products.reserved,
        blocked,
      ),
      packRemaining: await this.repository.packBalance(tenantId),
      /** Every note of the period, both types, however it was paid. */
      emitted:
        stored.authorized +
        stored.reserved +
        (await this.repository.productNotes(tenantId, stored.id)),
      shared: undefined as SharedStatus | undefined,
    };
  }
  private quota(
    included: number | null,
    used: number,
    reserved: number,
    blocked: boolean,
  ): NoteQuota {
    const remaining =
      included === null
        ? null
        : blocked
          ? 0
          : Math.max(included - used - reserved, 0);
    return {
      included,
      used,
      reserved,
      remaining,
      unlimited: included === null,
    };
  }
  /**
   * A shared workspace sees its own limit and use only. Every reader of `status` gets this view, so
   * the payer's quota, balance and payment data cannot leak through one of them.
   */
  private async sharedStatus(
    tenantId: string,
    current: CurrentBilling,
    sharing: PlanSharing,
    dailyUsage: number,
  ) {
    const lapsed = this.isBlocked(current);
    const payer = sharing.payerPeriod;
    const payerUnlimited = !lapsed && !!payer.unlimited;
    const available =
      sharing.payerAvulsoBalance > 0 ||
      (!lapsed && new BillingPeriod(payer).summary.included_remaining > 0);
    const productsAvailable =
      sharing.payerAvulsoBalance > 0 ||
      sharing.payerPackUnits > 0 ||
      (!lapsed &&
        (payerUnlimited ||
          sharing.payerProductUsed < (payer.productIncluded ?? 0)));
    const used = current.period.authorized + current.period.reserved;
    const limit = sharing.monthlyLimit ?? NO_NOTE_LIMIT;
    const limitReached = used >= limit;
    // The monthly limit counts every type together.
    const products = await this.repository.sharedProductNotes(
      tenantId,
      current.period.id,
    );
    const unlimited = payerUnlimited && sharing.monthlyLimit === null;
    const perType = (
      free: boolean,
      typeUsed: number,
      reserved: number,
    ): NoteQuota => ({
      included: sharing.monthlyLimit,
      used: typeUsed,
      reserved,
      remaining:
        !free || limitReached
          ? 0
          : sharing.monthlyLimit === null
            ? null
            : limit - used,
      unlimited,
    });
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
      unlimited,
      services: perType(
        available,
        current.period.authorized - products.authorized,
        current.period.reserved - products.reserved,
      ),
      products: perType(
        productsAvailable,
        products.authorized,
        products.reserved,
      ),
      packRemaining: 0,
      emitted: used,
      shared: {
        payerTenantId: sharing.payerTenantId,
        monthlyLimit: sharing.monthlyLimit,
        available,
        productsAvailable,
        limitReached,
        lapsed,
      } as SharedStatus | undefined,
    };
  }
  /**
   * Reserves one note. Each type spends its own plan quota first. When it is used up (or the plan
   * lapsed), a service note takes one avulso and a product note takes a unit of a pack, opening a
   * pack with one avulso when none is left. An unlimited plan never refuses and spends neither.
   *
   * Returns the period id when the plan paid a service note, null when an avulso did, and the
   * bucket for a product note. A shared workspace checks its own limit and then spends the
   * payer's, returning both sides.
   */
  async reserve(
    tenantId: string,
    documentType = 'nfse',
  ): Promise<ReservationFunding> {
    return this.repository.locked(tenantId, async () => {
      const current = await this.repository.current(tenantId);
      return current.sharing
        ? this.reserveShared(tenantId, current, current.sharing, documentType)
        : this.reserveOwn(tenantId, current, documentType);
    });
  }
  private async reserveOwn(
    tenantId: string,
    current: CurrentBilling,
    documentType: string,
  ): Promise<string | null | ProductFunding> {
    if (documentType !== 'nfse') return this.reserveProduct(tenantId, current);
    const period = new BillingPeriod(current.period);
    try {
      period.reserve(
        this.isBlocked(current),
        current.plan.dailyLimit,
        await this.dailyUsed(tenantId, current),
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
        this.exhausted(tenantId, 'service');
      throw error;
    }
    await this.repository.savePeriod(period.state, tenantId);
    return period.state.id;
  }
  /** Call it under the billing lock: two notes must not open two packs when one is enough. */
  private async reserveProduct(
    tenantId: string,
    current: CurrentBilling,
  ): Promise<ProductFunding> {
    const { id, unlimited, productIncluded } = current.period;
    const blocked = this.isBlocked(current);
    const quota: ProductFunding = { bucket: 'product', productPeriodId: id };
    const pack: ProductFunding = { bucket: 'pack', productPeriodId: id };
    if (!blocked) {
      let free = !!unlimited;
      if (!free) {
        const used = await this.repository.productUsage(tenantId, id);
        free = used.authorized + used.reserved < (productIncluded ?? 0);
      }
      if (free) {
        const limit = current.plan.dailyLimit;
        if (
          limit !== null &&
          (await this.dailyUsed(tenantId, current)) >= limit
        )
          throw new BillingRuleError(
            'daily_limit_exceeded',
            'Daily processing limit reached',
          );
        return quota;
      }
    }
    if ((await this.repository.packBalance(tenantId)) > 0) return pack;
    if ((await this.repository.avulsoBalance(tenantId)) > 0) {
      await this.repository.openPack(tenantId);
      return pack;
    }
    this.exhausted(tenantId, 'product');
    throw blocked
      ? new BillingRuleError(
          'plan_blocked',
          'Paid subscription required or payment grace expired',
        )
      : new BillingRuleError('monthly_limit_exceeded', PRODUCT_LIMIT_MESSAGE);
  }
  private async dailyUsed(
    tenantId: string,
    current: CurrentBilling,
  ): Promise<number> {
    return current.plan.dailyLimit === null
      ? 0
      : this.repository.dailyUsage(tenantId);
  }
  private exhausted(tenantId: string, notes: 'service' | 'product'): void {
    this.eventBus?.publishBestEffort(
      accountNotice(tenantId, { kind: 'credits-exhausted', notes }),
    );
  }
  private async reserveShared(
    tenantId: string,
    current: CurrentBilling,
    sharing: PlanSharing,
    documentType: string,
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
    const paid = await this.repository.asPayer(tenantId, async (payerId) =>
      this.reserveOwn(
        payerId,
        await this.repository.current(payerId),
        documentType,
      ),
    );
    own.reserved += 1;
    await this.repository.savePeriod(own, tenantId);
    if (limit !== null && used + 1 >= limit) limitReached();
    return typeof paid === 'object' && paid !== null
      ? { periodId: own.id, payerPeriodId: null, product: paid }
      : { periodId: own.id, payerPeriodId: paid };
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
      product: funding.product,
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
