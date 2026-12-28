import { ApplicationEventBus } from '@/shared/events/application-event-bus';
import { accountNotice } from '@/shared/events/account-notice.events';
import { TenantWorkDiscovery } from '@/infra/persistence/typeorm/tenant-work-discovery';
import { Injectable, Logger, Optional } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { BillingRepository } from '../domain/billing.repository';
import {
  BillingProvider,
  type ProviderSubscription,
} from '../domain/billing-provider.port';
import { planActivatedNotice } from '../domain/plan-activated-notice';
import { subscriptionDecision } from '../domain/subscription-policy';
import { hasPaidAccess } from '../domain/billing-policy';
import { BillingRuleError } from '../domain/billing-period';
import { isSupportedStripeEvent } from '../domain/stripe-webhook-events';
import { StripePaymentsService } from './stripe-payments.service';
import { PaymentReversalService } from './payment-reversal.service';
import { AccountAuditRecorder } from '@/modules/account-audit/domain/account-audit';
import { hasLivePaidPlan } from './live-paid-plan';

@Injectable()
export class BillingService {
  private readonly logger = new Logger(BillingService.name);
  constructor(
    private readonly discovery: TenantWorkDiscovery,
    private readonly repository: BillingRepository,
    private readonly provider: BillingProvider,
    @Optional() private readonly payments?: StripePaymentsService,
    @Optional() private readonly eventBus?: ApplicationEventBus,
    @Optional() private readonly audit?: AccountAuditRecorder,
    @Optional() private readonly reversals?: PaymentReversalService,
  ) {}

  async checkout(tenantId: string, planSlug: string, requestKey: string) {
    if (!requestKey || requestKey.length > 200)
      throw new BillingRuleError(
        'idempotency_key_required',
        'Idempotency-Key must contain 1 to 200 characters',
      );
    // Persist the intent before any provider call. A lost response always resumes this same intent.
    await this.repository.locked(tenantId, async () => {
      const plan = await this.repository.plan(planSlug);
      if (!plan?.active || plan.slug === 'free')
        throw new BillingRuleError(
          'invalid_checkout_plan',
          'An active paid plan is required',
        );
      const state = await this.repository.billing(tenantId);
      const intent = state?.checkoutState;
      if (intent?.requestKey === requestKey) {
        if (intent.planSlug !== planSlug)
          throw new BillingRuleError(
            'idempotency_conflict',
            'Idempotency-Key already belongs to another plan',
            'conflict',
          );
        return;
      }
      if (
        intent &&
        (!intent.sessionId ||
          (intent.expiresAt && new Date(intent.expiresAt) > new Date()))
      ) {
        if (intent.planSlug !== planSlug)
          throw new BillingRuleError(
            'checkout_in_progress',
            'Another plan checkout is already open',
            'conflict',
          );
        return;
      }
      await this.repository.saveBilling(tenantId, {
        checkoutState: {
          id: randomUUID(),
          requestKey,
          planSlug,
          sessionId: null,
          url: null,
          expiresAt: null,
          createdAt: new Date().toISOString(),
        },
      });
    });
    return this.repository.locked(tenantId, async () => {
      let billing = await this.repository.billing(tenantId);
      const intent = billing!.checkoutState!;
      if (!billing!.stripeCustomerId) {
        const customerId = await this.provider.createCustomer(
          tenantId,
          billing!.billingEmail,
        );
        await this.repository.saveBilling(tenantId, {
          stripeCustomerId: customerId,
        });
        billing = await this.repository.billing(tenantId);
      }
      const customerId = billing!.stripeCustomerId!;
      const existing = intent.sessionId
        ? await this.provider.checkout(intent.sessionId)
        : await this.provider.findCheckout(customerId, intent.id);
      if (existing) {
        if (existing.customerId !== customerId)
          throw new BillingRuleError(
            'checkout_owner_mismatch',
            'Checkout ownership mismatch',
            'conflict',
          );
        await this.repository.saveBilling(tenantId, {
          checkoutState: {
            ...intent,
            sessionId: existing.id,
            url: existing.url,
            expiresAt: existing.expiresAt.toISOString(),
          },
        });
        if (existing.status === 'expired')
          throw new BillingRuleError(
            'checkout_expired',
            'Checkout expired; use a new Idempotency-Key',
            'conflict',
          );
        return { session_id: existing.id, url: existing.url };
      }
      if ((await this.provider.liveSubscriptions(customerId)).length)
        throw new BillingRuleError(
          'subscription_exists',
          'Change the existing subscription instead of creating another checkout',
          'conflict',
        );
      const session = await this.provider.createCheckout(
        customerId,
        tenantId,
        intent.planSlug,
        intent.id,
      );
      if (!session.url)
        throw new BillingRuleError(
          'checkout_url_missing',
          'Provider did not return a checkout URL',
          'conflict',
        );
      await this.repository.saveBilling(tenantId, {
        checkoutState: {
          ...intent,
          sessionId: session.id,
          url: session.url,
          expiresAt: session.expiresAt.toISOString(),
        },
      });
      return { session_id: session.id, url: session.url };
    });
  }

  async checkoutStatus(tenantId: string, sessionId: string) {
    const billing = await this.repository.billing(tenantId);
    if (!billing?.stripeCustomerId)
      throw new BillingRuleError(
        'checkout_not_found',
        'Checkout not found',
        'not_found',
      );
    const session = await this.provider.checkout(sessionId);
    if (session.customerId !== billing.stripeCustomerId)
      throw new BillingRuleError(
        'checkout_not_found',
        'Checkout not found',
        'not_found',
      );
    return {
      session_id: session.id,
      status: session.status,
      payment_status: session.paymentStatus,
      activated: session.intentId
        ? ((await this.payments?.isPaid(session.intentId)) ?? false)
        : session.subscriptionId === billing.stripeSubscriptionId &&
          hasPaidAccess(billing.stripeStatus, billing.paidUntil),
    };
  }

  /** True while a paid plan (from any provider) still covers today, grace included. */
  async hasLiveEntitlement(tenantId: string): Promise<boolean> {
    // Only a current plan counts: an account left on a retired plan (or on no plan)
    // must be able to buy one, whatever its old subscription still says.
    const { plan } = await this.repository.current(tenantId);
    const billing = await this.repository.billing(tenantId);
    return hasLivePaidPlan(
      plan.slug,
      billing?.stripeStatus ?? null,
      billing?.paidUntil ?? null,
    );
  }

  async changePlan(tenantId: string, slug: string) {
    return this.repository.locked(tenantId, async () => {
      const plan = await this.repository.plan(slug);
      if (!plan?.active)
        throw new BillingRuleError(
          'invalid_plan',
          'An active plan is required',
        );
      const billing = await this.repository.billing(tenantId);
      if (!billing?.stripeSubscriptionId)
        throw new BillingRuleError(
          'subscription_required',
          'Create a checkout to subscribe first',
          'conflict',
        );
      await this.provider.scheduleChange(billing.stripeSubscriptionId, slug);
      await this.applySubscription(
        tenantId,
        await this.provider.subscription(billing.stripeSubscriptionId),
      );
      const updated = await this.repository.billing(tenantId);
      return {
        scheduled_plan: updated?.pendingPlanSlug,
        effective_at: updated?.currentPeriodEnd?.toISOString(),
      };
    });
  }
  async portal(tenantId: string) {
    const billing = await this.repository.billing(tenantId);
    if (!billing?.stripeCustomerId)
      throw new BillingRuleError(
        'customer_required',
        'Subscribe before managing billing',
        'conflict',
      );
    return { url: await this.provider.portal(billing.stripeCustomerId) };
  }

  /**
   * The invoice only says which subscription payment went back. Failing to find it must not keep
   * the operators from being warned about the refund or dispute.
   */
  private async invoiceOfReversal(providerPaymentId: string) {
    try {
      return await this.provider.invoiceOfPayment(providerPaymentId);
    } catch (error) {
      this.logger.warn({
        event: 'stripe_invoice_of_payment_failed',
        reason: error instanceof Error ? error.message : 'unknown',
      });
      return null;
    }
  }

  async webhook(body: Buffer, signature: string) {
    const event = this.provider.verifyEvent(body, signature);
    if (!isSupportedStripeEvent(event.type)) {
      this.logger.debug({
        event: 'stripe_event_unsupported',
        stripeEventId: event.id,
        type: event.type,
      });
      return;
    }
    // A refund or dispute names the Stripe payment; our payment (and its workspace) comes from the session.
    const reversedIntentId = event.reversal?.providerPaymentId
      ? await this.provider.intentOfPayment(event.reversal.providerPaymentId)
      : null;
    // Not one of our one-time payments: it may be a monthly subscription invoice.
    const reversedInvoiceId =
      !reversedIntentId && event.reversal?.providerPaymentId
        ? await this.invoiceOfReversal(event.reversal.providerPaymentId)
        : null;
    const customerTenantId = event.customerId
      ? await this.repository.customerTenant(event.customerId)
      : null;
    const tenantId =
      (reversedIntentId
        ? await this.reversals?.tenantOf(reversedIntentId)
        : null) ?? customerTenantId;
    // Unknown events also need serialization: they share an event-specific lock.
    const withLock = (work: () => Promise<void>) =>
      tenantId
        ? this.repository.locked(tenantId, work)
        : this.repository.lockedProviderEvent(event.id, work);
    await withLock(async () => {
      if (await this.repository.eventSeen(event.id)) return;
      if (event.payment) {
        // One-time card payment (avulso notes, prepaid annual plan).
        if (event.payment.paid && this.payments)
          await this.payments.complete(event.payment.intentId, {
            amountCents: event.payment.amountCents,
            currency: event.payment.currency,
          });
      } else if (event.reversal) {
        // Refund or dispute: take back the unused part of what the payment delivered.
        if (this.reversals)
          await this.reversals.handle({
            kind: event.reversal.kind,
            reference: event.reversal.reference,
            intentId: reversedIntentId,
            invoiceId: reversedInvoiceId,
            tenantId,
            refundedCents: event.reversal.refundedCents,
            chargedCents: event.reversal.chargedCents,
          });
        else
          this.logger.warn({
            event: 'stripe_reversal_not_handled',
            stripeEventId: event.id,
            type: event.type,
          });
      } else if (tenantId && event.subscriptionId) {
        await this.applySubscription(
          tenantId,
          await this.provider.subscription(event.subscriptionId),
          event.type === 'invoice.paid'
            ? (event.invoice?.amountCents ?? null)
            : null,
        );
        if (event.type === 'invoice.paid' && event.invoice)
          await this.payments?.recordSubscriptionInvoice(
            tenantId,
            (await this.repository.current(tenantId)).plan.slug,
            event.invoice,
          );
        this.announce(tenantId, event.type);
      } else
        this.logger.debug({
          event: 'stripe_event_ignored',
          stripeEventId: event.id,
          type: event.type,
        });
      await this.repository.recordEvent(
        event.id,
        event.type,
        createHash('sha256').update(body).digest('hex'),
      );
    });
  }

  /** Tells the admins about the two events they must act on; replays never get here (eventSeen). */
  private announce(tenantId: string, type: string): void {
    if (type === 'invoice.payment_failed')
      this.eventBus?.publishBestEffort(
        accountNotice(tenantId, { kind: 'payment-failed' }),
      );
    else if (type === 'customer.subscription.deleted')
      this.eventBus?.publishBestEffort(
        accountNotice(tenantId, { kind: 'subscription-canceled' }),
      );
  }

  /** Verified provider state, never browser parameters or an unverified event payload. */
  private async applySubscription(
    tenantId: string,
    sub: ProviderSubscription,
    /** What the paid invoice charged, when the event that brought us here says it. */
    paidCents: number | null = null,
  ) {
    const billing = await this.repository.billing(tenantId);
    if (!billing || billing.stripeCustomerId !== sub.customerId) return;
    if (
      billing.stripeSubscriptionId &&
      billing.stripeSubscriptionId !== sub.id
    ) {
      const current = await this.provider.subscription(
        billing.stripeSubscriptionId,
      );
      if (!['canceled', 'incomplete_expired'].includes(current.status)) return;
      if (['canceled', 'incomplete_expired'].includes(sub.status)) return;
    }
    const plan = sub.planSlug ? await this.repository.plan(sub.planSlug) : null;
    if (!plan) {
      this.logger.error({
        event: 'stripe_unknown_plan',
        subscriptionId: sub.id,
      });
      return;
    }
    if (!plan.active) {
      // A subscription still priced on a retired plan must not pull the account back onto it.
      this.logger.warn({
        event: 'stripe_retired_plan_ignored',
        subscriptionId: sub.id,
        planSlug: plan.slug,
      });
      return;
    }
    const tenant = await this.repository.current(tenantId);
    const decision = subscriptionDecision(tenant.plan.slug, sub);
    const entitledPlan = await this.repository.plan(decision.planSlug);
    const planChanged = !!entitledPlan && entitledPlan.id !== tenant.plan.id;
    if (entitledPlan && planChanged)
      await this.repository.setPlan(tenantId, entitledPlan.id);
    await this.repository.saveBilling(tenantId, {
      stripeSubscriptionId: sub.id,
      stripeStatus: decision.status,
      paidUntil: sub.paidUntil,
      currentPeriodStart: sub.periodStart,
      currentPeriodEnd: sub.periodEnd,
      pendingPlanSlug: sub.cancelAtPeriodEnd ? 'free' : sub.pendingPlanSlug,
      cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
    });
    // The actor is the signed-in member on a plan change request, "Sistema" on a webhook or the reconciler.
    if (entitledPlan && planChanged)
      await this.audit?.record({
        tenantId,
        action: 'billing.plan_changed',
        target: {
          type: 'plan',
          id: entitledPlan.slug,
          label: entitledPlan.slug,
        },
        metadata: { from: tenant.plan.slug, to: entitledPlan.slug },
      });
    // One e-mail per move onto a paid plan. planChanged is read under the tenant lock against the plan
    // already assigned, so the hourly sync, a redelivered event and a renewal (same plan) never repeat it.
    if (entitledPlan && planChanged && entitledPlan.slug !== 'free')
      this.eventBus?.publishBestEffort(
        accountNotice(
          tenantId,
          planActivatedNotice(entitledPlan, {
            cycle: 'monthly',
            amountCents: paidCents,
            renewsAt: sub.paidUntil ?? sub.periodEnd,
            method: 'card',
          }),
        ),
      );
    // Snapshot the purchased allowance once. Later catalog changes do not reprice past use.
    if (decision.purchased) {
      const { period } = await this.repository.current(tenantId);
      if (
        !period.unlimited &&
        period.authorized === 0 &&
        period.reserved === 0
      ) {
        // The price of an existing subscription still carries the allowance it was sold with: it
        // may raise the period's quota, never lower what the catalog gives today.
        period.included = Math.max(period.included, sub.included);
        await this.repository.savePeriod(period, tenantId);
      }
    }
  }
  /**
   * The subscription runs to the end of what was paid and is not charged again. Safe to repeat.
   */
  async stopRenewal(tenantId: string): Promise<void> {
    for (const id of await this.liveSubscriptionsOf(tenantId))
      await this.provider.scheduleChange(id, 'free');
  }

  /** Ends the subscription now; for a workspace about to be erased. Safe to repeat. */
  async endSubscriptions(tenantId: string): Promise<void> {
    for (const id of await this.liveSubscriptionsOf(tenantId))
      await this.provider.cancelNow(id);
  }

  private async liveSubscriptionsOf(tenantId: string): Promise<string[]> {
    if (!this.provider.enabled) return [];
    const billing = await this.repository.billing(tenantId);
    return billing?.stripeCustomerId
      ? this.provider.liveSubscriptions(billing.stripeCustomerId)
      : [];
  }

  async reconcile() {
    if (!this.provider.enabled) return;
    await this.discovery.visit('billing-reconciliation', async (tenantId) => {
      try {
        await this.repository.locked(tenantId, async () => {
          const billing = await this.repository.billing(tenantId);
          const ids = billing?.stripeCustomerId
            ? await this.provider.liveSubscriptions(billing.stripeCustomerId)
            : [];
          const id = ids[0] ?? billing?.stripeSubscriptionId;
          if (id)
            await this.applySubscription(
              tenantId,
              await this.provider.subscription(id),
            );
        });
      } catch (error: unknown) {
        this.logger.error({
          event: 'billing_reconciliation_failed',
          tenantId,
          error,
        });
      }
    });
  }
}
