import type { DocumentRef } from '@/modules/fiscal-core/domain/document-type';
import type { BillingPeriodState } from './billing-period';

export interface BillingPlan {
  id: string;
  slug: string;
  name: string;
  active: boolean;
  monthlyCreditAllowance: number;
  creditUnitPriceCents: number;
  dailyLimit: number | null;
  maxActiveCompanies: number;
}
export interface CheckoutState {
  id: string;
  requestKey: string;
  planSlug: string;
  sessionId: string | null;
  url: string | null;
  expiresAt: string | null;
  createdAt: string;
}
export interface BillingState {
  tenantId: string;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  stripeStatus: string | null;
  paidUntil: Date | null;
  pendingPlanSlug: string | null;
  cancelAtPeriodEnd: boolean;
  currentPeriodStart: Date | null;
  currentPeriodEnd: Date | null;
  billingEmail: string | null;
  checkoutState: CheckoutState | null;
}

/** Usage rows of shared workspaces carry this instead of a plan slug. */
export const SHARED_PERIOD_SLUG = 'shared';

/** Present on `current()` when the workspace spends another workspace's plan. */
export interface PlanSharing {
  payerTenantId: string;
  monthlyLimit: number | null;
  workspaceName: string | null;
  payerPeriod: BillingPeriodState;
  payerAvulsoBalance: number;
}

export interface CurrentBilling {
  /** The payer's plan and billing when the workspace is shared. */
  plan: BillingPlan;
  billing: BillingState | null;
  /** The workspace's own usage row. */
  period: BillingPeriodState;
  sharing?: PlanSharing;
}

/** How the payer's side of one shared reservation was recorded. */
export interface PayerReservation {
  paidByTenantId: string;
  paidPeriodId: string | null;
  paidTransactionId: string | null;
}

export abstract class BillingRepository {
  /** The payer of this workspace, or null when it has its own plan. */
  abstract payerOf(tenantId: string): Promise<string | null>;
  /**
   * Runs `work` as the payer of `tenantId`, in the same transaction and under the payer's billing
   * lock (always taken after the shared workspace's own). The payer comes from the database.
   */
  abstract asPayer<T>(
    tenantId: string,
    work: (payerTenantId: string) => Promise<T>,
  ): Promise<T>;
  /** Records on the shared workspace's reservation what paid it; avulso also debits the payer. */
  abstract recordPayer(input: {
    tenantId: string;
    reservationId: string;
    payerPeriodId: string | null;
    amount: number;
    documentType: string;
  }): Promise<void>;
  /** What paid the live reservation of a document; null when it has none. */
  abstract payerReservation(ref: DocumentRef): Promise<PayerReservation | null>;
  /** Gives an avulso debit back to the payer. A second call fails on the unique index. */
  abstract refundPayerDebit(
    payerTenantId: string,
    debitId: string,
  ): Promise<void>;
  abstract lockedProviderEvent<T>(
    eventId: string,
    work: () => Promise<T>,
  ): Promise<T>;
  abstract locked<T>(tenantId: string, work: () => Promise<T>): Promise<T>;
  abstract current(tenantId: string, now?: Date): Promise<CurrentBilling>;
  abstract billing(tenantId: string): Promise<BillingState | null>;
  abstract saveBilling(
    tenantId: string,
    patch: Partial<BillingState>,
  ): Promise<void>;
  abstract plan(slug: string): Promise<BillingPlan | null>;
  abstract setPlan(tenantId: string, planId: string): Promise<void>;
  abstract savePeriod(
    period: BillingPeriodState,
    tenantId: string,
  ): Promise<void>;
  abstract period(
    id: string,
    tenantId: string,
  ): Promise<BillingPeriodState | null>;
  abstract reservedPeriod(
    invoiceId: string,
    tenantId: string,
  ): Promise<string | null>;
  /** Same as `reservedPeriod`, for any fiscal document type. */
  abstract reservedPeriodFor(ref: DocumentRef): Promise<string | null>;
  abstract dailyUsage(tenantId: string): Promise<number>;
  /** Spendable avulso + bonus notes: grants minus reservations, refunds included. */
  abstract avulsoBalance(tenantId: string): Promise<number>;
  abstract customerTenant(customerId: string): Promise<string | null>;
  abstract eventSeen(id: string): Promise<boolean>;
  abstract recordEvent(id: string, type: string, hash: string): Promise<void>;
}
