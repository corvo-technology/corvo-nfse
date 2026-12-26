export interface ProviderSubscription {
  id: string;
  customerId: string;
  status: string;
  planSlug: string | null;
  periodStart: Date;
  periodEnd: Date;
  paidUntil: Date | null;
  paidPlanSlug: string | null;
  included: number;
  cancelAtPeriodEnd: boolean;
  pendingPlanSlug: string | null;
}
export interface ProviderCheckout {
  id: string;
  url: string | null;
  expiresAt: Date;
  status: string | null;
  paymentStatus: string;
  customerId: string | null;
  subscriptionId: string | null;
  /** Our payment intent for a one-time (mode=payment) session. */
  intentId?: string | null;
}
export interface ProviderEvent {
  id: string;
  type: string;
  customerId: string | null;
  subscriptionId: string | null;
  /** Set for a completed one-time (mode=payment) checkout session. */
  payment?: {
    intentId: string;
    paid: boolean;
    /** What the session really charged (after coupons), in cents. Null when Stripe did not say. */
    amountCents: number | null;
    /** Lower-case ISO code, e.g. `brl`. */
    currency: string | null;
  } | null;
  /** Set for `charge.refunded` and `charge.dispute.created`. */
  reversal?: {
    kind: 'refund' | 'dispute';
    /** Stripe's own payment id of the charge (`pi_...`), used to find our payment. */
    providerPaymentId: string | null;
    /** Stripe's id of the charge or of the dispute, for the ops alert. */
    reference: string;
    /** Total refunded so far on the charge (a refund event is cumulative). */
    refundedCents: number;
    /** What the charge took, in cents. */
    chargedCents: number;
  } | null;
  /** Set for invoice.paid of a subscription with an amount above zero. */
  invoice?: { id: string; amountCents: number; paidAt: Date } | null;
}

export abstract class BillingProvider {
  abstract get enabled(): boolean;
  abstract createCustomer(
    tenantId: string,
    email: string | null,
  ): Promise<string>;
  abstract liveSubscriptions(customerId: string): Promise<string[]>;
  abstract checkout(id: string): Promise<ProviderCheckout>;
  abstract findCheckout(
    customerId: string,
    intentId: string,
  ): Promise<ProviderCheckout | null>;
  abstract createCheckout(
    customerId: string,
    tenantId: string,
    planSlug: string,
    intentId: string,
  ): Promise<ProviderCheckout>;
  abstract createPaymentCheckout(
    customerId: string,
    tenantId: string,
    input: {
      name: string;
      amountCents: number;
      intentId: string;
      allowPromotionCodes?: boolean;
    },
  ): Promise<{ id: string; url: string | null }>;
  /** Our payment id (the checkout `intent_id`) behind a Stripe payment, or null when it is not one of ours. */
  abstract intentOfPayment(providerPaymentId: string): Promise<string | null>;
  /** The subscription invoice behind a Stripe payment, or null when there is none. */
  abstract invoiceOfPayment(providerPaymentId: string): Promise<string | null>;
  abstract subscription(id: string): Promise<ProviderSubscription>;
  abstract scheduleChange(
    subscriptionId: string,
    planSlug: string,
  ): Promise<void>;
  abstract cancelNow(subscriptionId: string): Promise<void>;
  abstract portal(customerId: string): Promise<string>;
  abstract verifyEvent(body: Buffer, signature: string): ProviderEvent;
}
