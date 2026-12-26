import { randomUUID } from 'node:crypto';
import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { BillingProvider } from '../domain/billing-provider.port';
import { BillingRepository } from '../domain/billing.repository';
import {
  PaymentIntentStore,
  type PaymentIntent,
} from '../domain/payment-intent';
import { PaymentOpsAlert } from '../domain/payment-ops-alert';
import { assertReplayMatches } from './checkout-replay';
import { PaymentFulfillmentService } from './payment-fulfillment.service';
import {
  AVULSO_UNIT_CENTS,
  assertAvulsoUnits,
} from '@/modules/credits/domain/avulso';
import { PricingService } from '@/modules/plans/application/pricing.service';
import type { BillingCycle, PlanSlug } from '@/modules/plans/domain/plan';

export type OneTimePurchase =
  | { kind: 'avulso'; units: number }
  | { kind: 'plan'; planSlug: PlanSlug; cycle: BillingCycle };

export interface CardCheckout {
  method: 'card';
  url: string;
  /** Row of the payment (also on an idempotent replay), so a caller can follow it. */
  paymentId?: string;
  /** Stripe checkout session id, only when the session was created now. */
  sessionId?: string;
}

/**
 * A coupon may discount the annual plan, never to nothing: a session that charged less than this
 * share of the price is held for review instead of delivered (a broad coupon would be abused).
 * Avulso notes accept no coupon, so they must be charged exactly the price.
 */
export const MIN_ANNUAL_PAID_PERCENT = 50;

/** What Stripe really charged for a checkout session. */
export interface CardCharge {
  amountCents: number | null;
  currency: string | null;
}

/** One-time card payments: avulso notes and prepaid annual plans. Monthly plans stay Stripe subscriptions. */
@Injectable()
export class StripePaymentsService {
  private readonly logger = new Logger(StripePaymentsService.name);

  constructor(
    private readonly provider: BillingProvider,
    private readonly billing: BillingRepository,
    private readonly intents: PaymentIntentStore,
    private readonly fulfillment: PaymentFulfillmentService,
    private readonly pricing: PricingService,
    private readonly ops: PaymentOpsAlert,
  ) {}

  async start(
    tenantId: string,
    purchase: OneTimePurchase,
    idempotencyKey: string,
  ): Promise<CardCheckout> {
    const previous = await this.intents.findByKey(tenantId, idempotencyKey);
    if (previous) {
      assertReplayMatches(previous, {
        provider: 'stripe',
        kind: purchase.kind,
        planSlug: purchase.kind === 'plan' ? purchase.planSlug : null,
        cycle: purchase.kind === 'plan' ? purchase.cycle : null,
        units: purchase.kind === 'avulso' ? purchase.units : null,
      });
      return {
        method: 'card',
        url: previous.checkout!.paymentLinkUrl,
        paymentId: previous.id,
      };
    }

    let amountCents: number;
    let name: string;
    if (purchase.kind === 'avulso') {
      try {
        assertAvulsoUnits(purchase.units);
      } catch (error) {
        throw new BadRequestException({
          code: 'CHECKOUT_INVALID',
          message: (error as Error).message,
        });
      }
      amountCents = purchase.units * AVULSO_UNIT_CENTS;
      name = `Corvo: ${purchase.units} notas avulsas`;
    } else {
      if (purchase.cycle !== 'annual')
        throw new BadRequestException({
          code: 'USE_SUBSCRIPTION_CHECKOUT',
          message:
            'Monthly plans are subscriptions: use the subscription checkout',
        });
      const quote = this.pricing.calculateQuote(purchase.planSlug, 'annual');
      amountCents = quote.chargeTotalCents;
      name = `Corvo ${quote.name} (anual)`;
    }

    const customerId = await this.customerId(tenantId);
    const intentId = randomUUID();
    const paymentId = randomUUID();
    const session = await this.provider.createPaymentCheckout(
      customerId,
      tenantId,
      {
        name,
        amountCents,
        intentId,
        // Coupons are only valid for the annual plan, never for avulso notes.
        allowPromotionCodes: purchase.kind === 'plan',
      },
    );
    if (!session.url)
      throw new BadRequestException({
        code: 'CHECKOUT_UNAVAILABLE',
        message: 'Stripe did not return a payment url',
      });
    await this.intents.insert({
      id: paymentId,
      tenantId,
      kind: purchase.kind,
      planSlug: purchase.kind === 'plan' ? purchase.planSlug : null,
      cycle: purchase.kind === 'plan' ? purchase.cycle : null,
      units: purchase.kind === 'avulso' ? purchase.units : null,
      amountCents,
      provider: 'stripe',
      providerRef: intentId,
      idempotencyKey,
      status: 'pending',
      expiresAt: null,
      paidAt: null,
      checkout: {
        method: 'card',
        brCode: null,
        qrCodeImage: null,
        paymentLinkUrl: session.url,
        expiresAt: null,
      },
      createdAt: new Date(),
    });
    return {
      method: 'card',
      url: session.url,
      paymentId,
      sessionId: session.id,
    };
  }

  /** True once the purchase behind this Stripe session was delivered. */
  async isPaid(intentId: string): Promise<boolean> {
    return (
      (await this.intents.findByRef('stripe', intentId))?.status === 'paid'
    );
  }

  /**
   * Called for a verified, paid Stripe checkout session, inside the tenant transaction: the mark and
   * the delivery commit together, so a failure leaves the payment unpaid and the redelivery retries.
   */
  async complete(intentId: string, charge: CardCharge): Promise<void> {
    const intent = await this.intents.findByRef('stripe', intentId);
    if (!intent) return;
    const problem = this.chargeProblem(intent, charge);
    if (problem) {
      await this.hold(intent, charge, problem);
      return;
    }
    const paidCents = charge.amountCents ?? intent.amountCents;
    if (!(await this.intents.markPaid(intent.id, new Date(), paidCents)))
      return;
    await this.fulfillment.apply(intent);
  }

  /** Why the money Stripe took does not cover this purchase, or null when it does. */
  private chargeProblem(
    intent: PaymentIntent,
    charge: CardCharge,
  ): string | null {
    if (charge.currency !== 'brl') return 'moeda diferente de BRL';
    if (charge.amountCents === null) return 'valor cobrado não informado';
    if (intent.kind === 'avulso')
      return charge.amountCents === intent.amountCents
        ? null
        : 'valor diferente do preço das notas';
    const floor = Math.ceil(
      (intent.amountCents * MIN_ANNUAL_PAID_PERCENT) / 100,
    );
    return charge.amountCents >= floor
      ? null
      : `desconto acima de ${100 - MIN_ANNUAL_PAID_PERCENT}%`;
  }

  /** Nothing is delivered: the payment waits for a person, as a Pix of the wrong value does. */
  private async hold(
    intent: PaymentIntent,
    charge: CardCharge,
    problem: string,
  ): Promise<void> {
    const before = intent.status;
    this.logger.warn({
      event: 'stripe_amount_mismatch',
      intentId: intent.id,
      expected: intent.amountCents,
      charged: charge.amountCents,
      currency: charge.currency,
      problem,
    });
    if (!['pending', 'authorized', 'expired'].includes(before)) return;
    await this.intents.setStatus(intent.id, 'mismatch', [
      'pending',
      'authorized',
      'expired',
    ]);
    await this.ops.notify({
      title: 'Pagamento no cartão com valor diferente',
      explanation: `O Stripe cobrou um valor que não confere com a compra (${problem}). Nada foi liberado. Confira o pagamento no Stripe e, se estiver certo, libere as notas ou o plano à mão.`,
      rows: [
        ['Workspace', intent.tenantId],
        ['Pagamento', intent.id],
        ['Compra', intent.kind === 'plan' ? 'plano anual' : 'notas avulsas'],
        ['Esperado (centavos)', String(intent.amountCents)],
        ['Cobrado (centavos)', String(charge.amountCents ?? 'não informado')],
        ['Moeda', charge.currency ?? 'não informada'],
      ],
    });
  }

  /** Records a paid Stripe subscription charge as revenue. A redelivered invoice is a no-op. */
  async recordSubscriptionInvoice(
    tenantId: string,
    planSlug: string,
    invoice: { id: string; amountCents: number; paidAt: Date },
  ): Promise<void> {
    try {
      await this.intents.insert({
        id: randomUUID(),
        tenantId,
        kind: 'plan',
        planSlug,
        cycle: 'monthly',
        units: null,
        amountCents: invoice.amountCents,
        provider: 'stripe',
        providerRef: invoice.id,
        idempotencyKey: null,
        status: 'paid',
        expiresAt: null,
        paidAt: invoice.paidAt,
        checkout: null,
        createdAt: new Date(),
      });
    } catch (error) {
      if ((error as { code?: string } | null)?.code !== '23505') throw error;
    }
  }

  private async customerId(tenantId: string): Promise<string> {
    const state = await this.billing.billing(tenantId);
    if (state?.stripeCustomerId) return state.stripeCustomerId;
    const id = await this.provider.createCustomer(
      tenantId,
      state?.billingEmail ?? null,
    );
    await this.billing.saveBilling(tenantId, { stripeCustomerId: id });
    return id;
  }
}
