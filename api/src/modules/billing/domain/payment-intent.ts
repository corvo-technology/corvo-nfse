export type PaymentIntentKind = 'plan' | 'avulso';
export type PaymentIntentStatus =
  | 'pending'
  | 'authorized'
  | 'paid'
  | 'expired'
  | 'mismatch'
  | 'rejected'
  | 'cancelled'
  /** Paid, then returned to the buyer in full (Stripe refund). */
  | 'refunded'
  /** Paid, then contested with the card issuer (Stripe dispute). */
  | 'disputed';

/** The referral rates and deadlines a payment was confirmed under. */
export interface ReferralTerms {
  firstPaymentPercent: number;
  recurringPercent: number;
  commissionMonths: number;
  holdDays: number;
}

export interface PaymentIntent {
  id: string;
  tenantId: string;
  kind: PaymentIntentKind;
  planSlug: string | null;
  cycle: 'monthly' | 'annual' | null;
  units: number | null;
  amountCents: number;
  provider: 'woovi' | 'stripe';
  /** Woovi correlationID. */
  providerRef: string;
  idempotencyKey: string | null;
  status: PaymentIntentStatus;
  expiresAt: Date | null;
  paidAt: Date | null;
  /** What the customer needs to pay; replayed on an idempotent retry. */
  checkout: PixCheckout | null;
  createdAt: Date;
  paidCents?: number | null;
  refundedCents?: number;
}

export interface PixCheckout {
  /** 'card' for Stripe sessions: only paymentLinkUrl is meaningful then. */
  method: 'pix' | 'card';
  brCode: string | null;
  qrCodeImage: string | null;
  paymentLinkUrl: string;
  expiresAt: string | null;
  /** Provider's own id for the contract (Woovi globalID), used to cancel it. */
  providerId?: string | null;
  /** Our payment id, so the screen can ask whether this very payment was confirmed. */
  paymentId?: string;
}

export abstract class PaymentIntentStore {
  abstract findByKey(
    tenantId: string,
    idempotencyKey: string,
  ): Promise<PaymentIntent | null>;
  /** One payment of this tenant (null for another tenant's id). */
  abstract findById(
    tenantId: string,
    id: string,
  ): Promise<PaymentIntent | null>;
  abstract findByRef(
    provider: string,
    providerRef: string,
  ): Promise<PaymentIntent | null>;
  /** The tenant's Pix Automático contracts that can still charge (waiting authorization, or active), newest first. */
  abstract findLiveSubscriptions(tenantId: string): Promise<PaymentIntent[]>;
  /** The contract whose provider-side id (`checkout.providerId`, Woovi globalID) is this one. */
  abstract findByProviderId(
    provider: PaymentIntent['provider'],
    providerId: string,
  ): Promise<PaymentIntent | null>;
  /** Pending intents of a provider created since `since`, oldest first (what a reconciler re-checks). */
  abstract findPendingSince(
    provider: PaymentIntent['provider'],
    since: Date,
  ): Promise<PaymentIntent[]>;
  /** Paid payments of the tenant, newest first. */
  abstract listPaid(tenantId: string, limit: number): Promise<PaymentIntent[]>;
  /** Throws an error with code '23505' on a duplicate (provider, providerRef). */
  abstract insert(intent: PaymentIntent): Promise<void>;
  /**
   * Atomic pending/authorized/expired -> paid (a correct late payment is honored). False if already
   * paid. `paidCents` is what was really charged, when it differs from the price (a coupon).
   */
  abstract markPaid(
    id: string,
    paidAt: Date,
    paidCents?: number,
  ): Promise<boolean>;
  /** Keeps the largest amount ever returned to the buyer and asks for the commission to be redone. */
  abstract recordRefund(id: string, refundedCents: number): Promise<void>;
  abstract setStatus(
    id: string,
    status: PaymentIntentStatus,
    onlyFrom?: PaymentIntentStatus[],
  ): Promise<void>;
}
