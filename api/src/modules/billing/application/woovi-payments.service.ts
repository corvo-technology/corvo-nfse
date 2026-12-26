import { randomUUID } from 'node:crypto';
import { ApplicationEventBus } from '@/shared/events/application-event-bus';
import { accountNotice } from '@/shared/events/account-notice.events';

import {
  BadRequestException,
  Injectable,
  Logger,
  Optional,
  NotFoundException,
} from '@nestjs/common';
import {
  PaymentIntentStore,
  type PaymentIntent,
  type PixCheckout,
} from '../domain/payment-intent';
import { assertReplayMatches, type ExpectedPurchase } from './checkout-replay';
import { BillingRepository } from '../domain/billing.repository';
import { PaymentFulfillmentService } from './payment-fulfillment.service';
import {
  AVULSO_UNIT_CENTS,
  assertAvulsoUnits,
} from '@/modules/credits/domain/avulso';
import { PricingService } from '@/modules/plans/application/pricing.service';
import type { BillingCycle, PlanSlug } from '@/modules/plans/domain/plan';
import {
  WooviClient,
  type WooviChargeCustomer,
  type WooviCustomer,
} from '@/infra/external/woovi/woovi.client';

const CHARGE_TTL_SECONDS = 24 * 60 * 60;

export interface PixSubscriptionState {
  status: 'pending' | 'active';
  planSlug: string;
  brCode: string | null;
  paymentLinkUrl: string | null;
  /** The waiting payment, so its screen can follow it. */
  paymentId?: string;
}

export interface PaymentStatusView {
  id: string;
  /** `paid` also covers an authorized Pix Automático contract. */
  status: 'pending' | 'paid' | 'expired' | 'failed';
  kind: 'plan' | 'avulso';
  units: number | null;
  plan_slug: string | null;
  paid_at: string | null;
}

export interface WooviEvent {
  event?: string;
  charge?: {
    correlationID?: string;
    value?: number;
    subscription?: { correlationID?: string };
  };
  pix?: { value?: number };
  subscription?: { correlationID?: string };
  /**
   * PIX_AUTOMATIC_COBR_* events carry the installment (one cycle charge) itself: its `globalID` is
   * unique per cycle and `paymentSubscriptionGlobalID` is the contract's Woovi globalID. Some
   * deliveries nest it under `installment`.
   */
  globalID?: string;
  value?: number;
  paymentSubscriptionGlobalID?: string;
  installment?: {
    globalID?: string;
    value?: number;
    paymentSubscriptionGlobalID?: string;
  };
}

/** Reconciliation only looks at recent intents: older ones are long dead on Woovi's side. */
const RECONCILE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const FIRST_CYCLE_WINDOW_MS = 3 * 24 * 60 * 60 * 1000;
const firstCycleRef = (contractRef: string) => `${contractRef}:first`;

export type WooviReconcileResult =
  | 'paid'
  | 'expired'
  | 'authorized'
  | 'rejected'
  | 'cancelled'
  | 'still_pending'
  | 'unconfirmed';

const isDuplicate = (error: unknown) =>
  (error as { code?: string } | null)?.code === '23505';

@Injectable()
export class WooviPaymentsService {
  private readonly logger = new Logger(WooviPaymentsService.name);

  constructor(
    private readonly client: WooviClient,
    private readonly intents: PaymentIntentStore,
    private readonly fulfillment: PaymentFulfillmentService,
    private readonly pricing: PricingService,
    private readonly billing: BillingRepository,
    @Optional() private readonly eventBus?: ApplicationEventBus,
  ) {}

  async startAvulso(
    tenantId: string,
    units: number,
    idempotencyKey: string,
    customer?: Partial<WooviChargeCustomer>,
  ): Promise<PixCheckout> {
    try {
      assertAvulsoUnits(units);
    } catch (error) {
      throw new BadRequestException({
        code: 'CHECKOUT_INVALID',
        message: (error as Error).message,
      });
    }
    const buyer = this.assertBuyer(customer);
    const replay = await this.replay(tenantId, idempotencyKey, {
      kind: 'avulso',
      planSlug: null,
      cycle: null,
      units,
    });
    if (replay) return replay;
    const amountCents = units * AVULSO_UNIT_CENTS;
    const ref = randomUUID();
    const charge = await this.client.createCharge({
      correlationID: ref,
      valueCents: amountCents,
      comment: `Corvo: ${units} notas avulsas`,
      expiresInSeconds: CHARGE_TTL_SECONDS,
      customer: buyer,
    });
    return this.save({
      tenantId,
      kind: 'avulso',
      planSlug: null,
      cycle: null,
      units,
      amountCents,
      providerRef: ref,
      idempotencyKey,
      status: 'pending',
      checkout: this.pixCheckout(charge, CHARGE_TTL_SECONDS),
    });
  }

  async startPlan(
    tenantId: string,
    planSlug: PlanSlug,
    cycle: BillingCycle,
    idempotencyKey: string,
    customer: Partial<WooviCustomer> | undefined,
  ): Promise<PixCheckout> {
    const quote = this.pricing.calculateQuote(planSlug, cycle);
    if (cycle === 'monthly') this.assertPayer(customer);
    const replay = await this.replay(tenantId, idempotencyKey, {
      kind: 'plan',
      planSlug,
      cycle,
      units: null,
    });
    if (replay) return replay;
    const ref = randomUUID();
    const base = {
      tenantId,
      kind: 'plan' as const,
      planSlug,
      cycle,
      units: null,
      amountCents: quote.chargeTotalCents,
      providerRef: ref,
      idempotencyKey,
      status: 'pending' as const,
    };
    if (cycle === 'annual') {
      const charge = await this.client.createCharge({
        correlationID: ref,
        valueCents: quote.chargeTotalCents,
        comment: `Corvo ${quote.name} (anual)`,
        expiresInSeconds: CHARGE_TTL_SECONDS,
      });
      return this.save({
        ...base,
        checkout: this.pixCheckout(charge, CHARGE_TTL_SECONDS),
      });
    }
    await this.retirePendingContracts(tenantId);
    const sub = await this.client.createSubscription({
      correlationID: ref,
      customerCorrelationID: tenantId,
      planName: `Corvo ${quote.name}`,
      valueCents: quote.chargeTotalCents,
      comment: `Corvo ${quote.name} (mensal)`,
      customer: customer as WooviCustomer,
    });
    return this.save({
      ...base,
      checkout: {
        method: 'pix',
        brCode: sub.brCode,
        qrCodeImage: null,
        paymentLinkUrl: sub.paymentLinkUrl,
        expiresAt: null,
        providerId: sub.providerId,
      },
    });
  }

  /**
   * The charge must name its buyer (name and CPF/CNPJ), otherwise the sale reaches the invoicing
   * integration without a tax id and no note can be issued to them.
   */
  private assertBuyer(
    customer: Partial<WooviChargeCustomer> | undefined,
  ): WooviChargeCustomer {
    const name = customer?.name?.trim();
    const taxID = (customer?.taxID ?? '')
      .replace(/[^0-9A-Za-z]/g, '')
      .toUpperCase();
    const email = customer?.email?.trim();
    if (!name)
      throw new BadRequestException({
        code: 'PIX_PAYER_FIELD_REQUIRED',
        message: 'The Pix charge needs the buyer name',
      });
    if (taxID.length !== 11 && taxID.length !== 14)
      throw new BadRequestException({
        code: 'PIX_PAYER_FIELD_REQUIRED',
        message: 'The Pix charge needs the buyer CPF or CNPJ',
      });
    return { name, taxID, ...(email ? { email } : {}) };
  }

  /** A recurring Pix needs the payer's basics: Woovi rejects the contract without them. */
  private assertPayer(
    customer: Partial<WooviCustomer> | undefined,
  ): asserts customer is WooviCustomer {
    const missing = (value: string | undefined) => !value || !value.trim();
    const field = !customer
      ? 'customer'
      : missing(customer.name)
        ? 'name'
        : missing(customer.taxID)
          ? 'taxID'
          : missing(customer.email)
            ? 'email'
            : missing(customer.phone)
              ? 'phone'
              : null;
    if (field)
      throw new BadRequestException({
        code: 'PIX_PAYER_FIELD_REQUIRED',
        message: `Pix Automático needs the payer ${field}`,
      });
  }

  async handleEvent(payload: WooviEvent): Promise<void> {
    switch (payload.event) {
      case 'OPENPIX:CHARGE_COMPLETED':
        return this.onChargeCompleted(payload);
      case 'OPENPIX:CHARGE_EXPIRED': {
        const intent = await this.byRef(payload.charge?.correlationID);
        if (intent) await this.expire(intent);
        return;
      }
      // Woovi's real Pix Automático events are PIX_AUTOMATIC_*; the OPENPIX:SUBSCRIPTION_* names do not
      // exist on Woovi (it refuses to register them) and are only kept for old payloads and tests.
      case 'OPENPIX:SUBSCRIPTION_AUTHORIZED':
      case 'PIX_AUTOMATIC_APPROVED':
        return this.setSubscriptionStatus(payload, 'authorized', ['pending']);
      case 'OPENPIX:SUBSCRIPTION_REJECTED':
      case 'PIX_AUTOMATIC_REJECTED':
        return this.setSubscriptionStatus(payload, 'rejected');
      case 'OPENPIX:SUBSCRIPTION_CANCELLED':
        return this.setSubscriptionStatus(payload, 'cancelled');
      case 'PIX_AUTOMATIC_COBR_COMPLETED':
        return this.onCycleCompleted(payload);
      case 'PIX_AUTOMATIC_COBR_REJECTED':
        // No customer-facing path for a failed renewal exists yet: leave a trace for the operators.
        this.logger.warn({ event: 'woovi_cycle_rejected' });
        return;
      default:
        return;
    }
  }

  private async expire(intent: PaymentIntent): Promise<void> {
    const before = intent.status;
    await this.intents.setStatus(intent.id, 'expired', ['pending']);
    // Only the first delivery of an unpaid charge: a replay finds it already expired.
    if (before === 'pending') this.announce(intent.tenantId, 'pix-expired');
  }

  /** Never trust the webhook body alone: Woovi must say this charge is paid, for this value. */
  private async confirmedByWoovi(ref: string, expected: number) {
    const charge = await this.client.getCharge(ref);
    if (charge.status === 'COMPLETED' && charge.value === expected) return true;
    this.logger.warn({
      event: 'woovi_unconfirmed_payment',
      ref,
      status: charge.status,
    });
    return false;
  }

  /**
   * Marks paid and delivers in one tenant transaction, like the Stripe path: if delivery fails, or
   * the process dies halfway, nothing is kept, the payment stays unpaid and a redelivery tries again.
   */
  private settle(
    intent: PaymentIntent,
    deliver: () => Promise<void>,
  ): Promise<void> {
    return this.billing.locked(intent.tenantId, async () => {
      if (!(await this.intents.markPaid(intent.id, new Date()))) return;
      await deliver();
    });
  }

  private async onChargeCompleted(payload: WooviEvent): Promise<void> {
    const ref = payload.charge?.correlationID;
    const paid = payload.pix?.value ?? payload.charge?.value;
    if (!ref || typeof paid !== 'number') return;
    const intent = await this.byRef(ref);
    if (intent) {
      if (paid !== intent.amountCents) {
        const before = intent.status;
        this.logger.warn({
          event: 'woovi_amount_mismatch',
          ref,
          expected: intent.amountCents,
          paid,
        });
        await this.intents.setStatus(intent.id, 'mismatch', [
          'pending',
          'authorized',
          'expired',
        ]);
        if (before !== 'mismatch')
          this.announce(intent.tenantId, 'payment-mismatch');
        return;
      }
      if (!(await this.confirmedByWoovi(ref, intent.amountCents))) return;
      await this.settle(intent, () => this.fulfillment.apply(intent));
      return;
    }
    const contractRef = payload.charge?.subscription?.correlationID;
    const contract = await this.byRef(contractRef);
    if (!contract || contract.kind !== 'plan' || contract.cycle !== 'monthly')
      return;
    if (paid !== contract.amountCents) {
      this.logger.warn({ event: 'woovi_cycle_amount_mismatch', ref, paid });
      return;
    }
    if (!(await this.confirmedByWoovi(ref, contract.amountCents))) return;
    if (await this.firstCycleAlreadyReconciled(contract)) return;
    await this.activateCycle(contract, ref);
  }

  /**
   * The reconciler already released the first cycle under a synthetic ref; the webhook of that very
   * payment, arriving late with Woovi's real charge id, must not count it a second time. The next
   * cycle is a month away, so a short window separates the two.
   */
  /**
   * PIX_AUTOMATIC_COBR_COMPLETED: a cycle charge of a Pix Automático contract was paid (the first one
   * too, under PAYMENT_ON_APPROVAL). Same effect as a cycle CHARGE_COMPLETED: one row per cycle, keyed
   * by the installment id. Woovi confirms the contract is approved; the amount must be the contract's.
   */
  private async onCycleCompleted(payload: WooviEvent): Promise<void> {
    const installment = payload.installment ?? payload;
    const cycleId = installment.globalID;
    const contractId = installment.paymentSubscriptionGlobalID;
    if (!cycleId || !contractId) return;
    const contract = await this.intents.findByProviderId('woovi', contractId);
    if (!contract || contract.kind !== 'plan' || contract.cycle !== 'monthly')
      return;
    if (installment.value !== contract.amountCents) {
      this.logger.warn({ event: 'woovi_cycle_amount_mismatch', ref: cycleId });
      return;
    }
    const sub = await this.client.getSubscription(contractId);
    if (sub.pixRecurringStatus !== 'APPROVED') {
      this.logger.warn({
        event: 'woovi_unconfirmed_payment',
        ref: cycleId,
        status: sub.pixRecurringStatus,
      });
      return;
    }
    if (await this.firstCycleAlreadyReconciled(contract)) return;
    await this.activateCycle(contract, cycleId);
  }

  private async firstCycleAlreadyReconciled(
    contract: PaymentIntent,
  ): Promise<boolean> {
    const first = await this.intents.findByRef(
      'woovi',
      firstCycleRef(contract.providerRef),
    );
    return (
      !!first?.paidAt &&
      Date.now() - first.paidAt.getTime() < FIRST_CYCLE_WINDOW_MS
    );
  }

  private async activateCycle(
    contract: PaymentIntent,
    ref: string,
  ): Promise<void> {
    // One row per cycle charge makes redelivery a no-op (unique provider_ref).
    let cycle = await this.intents.findByRef('woovi', ref);
    if (!cycle) {
      cycle = {
        ...contract,
        id: randomUUID(),
        providerRef: ref,
        idempotencyKey: null,
        status: 'pending',
        paidAt: null,
        checkout: null,
        createdAt: new Date(),
      };
      try {
        await this.intents.insert(cycle);
      } catch (error) {
        if (!isDuplicate(error)) throw error;
        return; // a concurrent delivery owns this cycle
      }
    }
    const row = cycle;
    await this.settle(row, async () => {
      await this.fulfillment.activatePlan(
        contract.tenantId,
        contract.planSlug!,
        'monthly',
        { amountCents: contract.amountCents, method: 'pix-automatico' },
      );
      // apply() audits the confirmation of every other payment; this path skipped it.
      await this.fulfillment.confirmed(row);
    });
    // The first paid charge is the approval: the contract is now active. Marked after the release so
    // a failed release leaves the contract pending and a retry (webhook or reconciler) finishes it.
    await this.intents.setStatus(contract.id, 'authorized', ['pending']);
  }

  private async setSubscriptionStatus(
    payload: WooviEvent,
    status: 'authorized' | 'rejected' | 'cancelled',
    onlyFrom?: Array<'pending'>,
  ): Promise<void> {
    const intent = await this.byRef(payload.subscription?.correlationID);
    if (!intent) return;
    await this.applyContractStatus(intent, status, onlyFrom);
  }

  private async applyContractStatus(
    intent: PaymentIntent,
    status: 'authorized' | 'rejected' | 'cancelled',
    onlyFrom?: Array<'pending'>,
  ): Promise<void> {
    const before = intent.status;
    await this.intents.setStatus(intent.id, status, onlyFrom);
    if (before === status) return; // a replay: already told
    if (status === 'rejected') this.announce(intent.tenantId, 'payment-failed');
    else if (status === 'cancelled')
      this.announce(intent.tenantId, 'subscription-canceled');
  }

  /**
   * Safety net for a lost webhook: asks Woovi directly about every recent pending intent and applies
   * the answer through the same paths the webhook uses. A failure on one intent never stops the rest;
   * running it twice (or after the webhook finally arrives) changes nothing the second time.
   */
  async reconcilePending(): Promise<void> {
    const since = new Date(Date.now() - RECONCILE_WINDOW_MS);
    const pending = await this.intents.findPendingSince('woovi', since);
    for (const intent of pending) {
      try {
        const result = await this.reconcileIntent(intent);
        if (result !== 'still_pending')
          this.logger.log({
            event: 'woovi_reconciled',
            intentId: intent.id,
            kind: intent.kind,
            cycle: intent.cycle,
            result,
          });
      } catch (error) {
        this.logger.warn({
          event: 'woovi_reconcile_failed',
          intentId: intent.id,
          reason: error instanceof Error ? error.message : 'unknown',
        });
      }
    }
  }

  private reconcileIntent(
    intent: PaymentIntent,
  ): Promise<WooviReconcileResult> {
    return intent.kind === 'plan' && intent.cycle === 'monthly'
      ? this.reconcileContract(intent)
      : this.reconcileCharge(intent);
  }

  /** Single charges (avulso and the annual plan): same outcome as CHARGE_COMPLETED / CHARGE_EXPIRED. */
  private async reconcileCharge(
    intent: PaymentIntent,
  ): Promise<WooviReconcileResult> {
    const charge = await this.client.getCharge(intent.providerRef);
    if (charge.status === 'COMPLETED') {
      if (charge.value !== intent.amountCents) {
        this.logger.warn({
          event: 'woovi_unconfirmed_payment',
          ref: intent.providerRef,
          status: charge.status,
        });
        return 'unconfirmed';
      }
      await this.settle(intent, () => this.fulfillment.apply(intent));
      return 'paid';
    }
    if (charge.status === 'EXPIRED') {
      await this.expire(intent);
      return 'expired';
    }
    return 'still_pending';
  }

  /**
   * Monthly Pix Automático (journey PAYMENT_ON_APPROVAL: the payer approves the mandate by paying the
   * first charge). The plan is released by the first paid cycle, not by the authorization alone, so an
   * APPROVED contract gets the same cycle row and activation as a CHARGE_COMPLETED would give it. Woovi's
   * subscription answer carries no charge id, hence the synthetic ref (see firstCycleAlreadyReconciled).
   */
  private async reconcileContract(
    contract: PaymentIntent,
  ): Promise<WooviReconcileResult> {
    const sub = await this.client.getSubscription(
      contract.checkout?.providerId ?? contract.providerRef,
    );
    switch (sub.pixRecurringStatus) {
      case 'APPROVED':
        await this.activateCycle(contract, firstCycleRef(contract.providerRef));
        return 'authorized';
      case 'REJECTED':
        await this.applyContractStatus(contract, 'rejected');
        return 'rejected';
      case 'CANCELED':
      case 'CANCELLED':
        await this.applyContractStatus(contract, 'cancelled');
        return 'cancelled';
      default:
        return 'still_pending';
    }
  }

  private announce(
    tenantId: string,
    kind:
      | 'pix-expired'
      | 'payment-mismatch'
      | 'payment-failed'
      | 'subscription-canceled',
  ): void {
    this.eventBus?.publishBestEffort(accountNotice(tenantId, { kind }));
  }

  private byRef(ref: string | undefined) {
    return ref ? this.intents.findByRef('woovi', ref) : Promise.resolve(null);
  }

  private async replay(
    tenantId: string,
    key: string,
    expected: Omit<ExpectedPurchase, 'provider'>,
  ) {
    const intent = await this.intents.findByKey(tenantId, key);
    if (!intent) return null;
    assertReplayMatches(intent, { provider: 'woovi', ...expected });
    return intent.checkout && { ...intent.checkout, paymentId: intent.id };
  }

  /**
   * Where the tenant's Pix Automático stands: `pending` (created, waiting for the payer to authorize
   * and pay in the bank app; the QR is returned so it can be opened again) or `active`.
   */
  async pixSubscriptionState(
    tenantId: string,
  ): Promise<PixSubscriptionState | null> {
    const contracts = await this.intents.findLiveSubscriptions(tenantId);
    const active = contracts.find((c) => c.status === 'authorized');
    if (active)
      return {
        status: 'active',
        planSlug: active.planSlug!,
        brCode: null,
        paymentLinkUrl: null,
      };
    const pending = contracts[0];
    if (!pending) return null;
    return {
      status: 'pending',
      planSlug: pending.planSlug!,
      brCode: pending.checkout?.brCode ?? null,
      paymentLinkUrl: pending.checkout?.paymentLinkUrl ?? null,
      paymentId: pending.id,
    };
  }

  /** What the waiting screen asks: how this tenant's payment stands (null for an unknown or foreign id). */
  async paymentStatus(
    tenantId: string,
    id: string,
  ): Promise<PaymentStatusView | null> {
    const intent = await this.intents.findById(tenantId, id);
    if (!intent) return null;
    const status: PaymentStatusView['status'] =
      intent.status === 'paid' || intent.status === 'authorized'
        ? 'paid'
        : intent.status === 'pending'
          ? 'pending'
          : intent.status === 'expired'
            ? 'expired'
            : 'failed';
    return {
      id: intent.id,
      status,
      kind: intent.kind,
      units: intent.units,
      plan_slug: intent.planSlug,
      paid_at: intent.paidAt?.toISOString() ?? null,
    };
  }

  /** Stops future Pix Automático charges: every open contract is cancelled. The period already paid stays valid. */
  async cancelPixSubscription(tenantId: string): Promise<void> {
    const contracts = await this.intents.findLiveSubscriptions(tenantId);
    if (contracts.length === 0)
      throw new NotFoundException({
        code: 'PIX_SUBSCRIPTION_NOT_FOUND',
        message: 'No Pix Automático subscription to cancel',
      });
    for (const contract of contracts) {
      await this.client.cancelSubscription(
        contract.checkout?.providerId ?? contract.providerRef,
      );
      await this.intents.setStatus(contract.id, 'cancelled');
    }
  }

  /** A new contract replaces one still waiting for authorization, so two never wait at once. */
  private async retirePendingContracts(tenantId: string): Promise<void> {
    for (const contract of await this.intents.findLiveSubscriptions(tenantId)) {
      if (contract.status !== 'pending') continue;
      try {
        await this.client.cancelSubscription(
          contract.checkout?.providerId ?? contract.providerRef,
        );
        await this.intents.setStatus(contract.id, 'cancelled', ['pending']);
      } catch (error) {
        // Only a courtesy: the new contract must not be blocked by it.
        this.logger.warn({
          event: 'woovi_pending_contract_not_retired',
          reason: error instanceof Error ? error.message : 'unknown',
        });
      }
    }
  }

  private pixCheckout(
    charge: { brCode: string; qrCodeImage: string; paymentLinkUrl: string },
    ttlSeconds: number,
  ): PixCheckout {
    return {
      method: 'pix',
      brCode: charge.brCode,
      qrCodeImage: charge.qrCodeImage,
      paymentLinkUrl: charge.paymentLinkUrl,
      expiresAt: new Date(Date.now() + ttlSeconds * 1000).toISOString(),
    };
  }

  private async save(
    input: Omit<
      PaymentIntent,
      'id' | 'provider' | 'expiresAt' | 'paidAt' | 'createdAt'
    >,
  ): Promise<PixCheckout> {
    const id = randomUUID();
    await this.intents.insert({
      ...input,
      id,
      provider: 'woovi',
      expiresAt: input.checkout?.expiresAt
        ? new Date(input.checkout.expiresAt)
        : null,
      paidAt: null,
      createdAt: new Date(),
    });
    return { ...input.checkout!, paymentId: id };
  }
}
