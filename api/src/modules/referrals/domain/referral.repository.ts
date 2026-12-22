import type { ReferralTerms } from '@/modules/billing/domain/payment-intent';
import type { CommissionKind } from './commission';

export interface ReferralBalance {
  /** Released by date, minus what was paid or is being paid. Negative after a late refund. */
  availableCents: number;
  pendingCents: number;
  paidCents: number;
  paidCount: number;
  hasOpenPayout: boolean;
}

export interface ReferralParticipant {
  code: string;
  termsVersion: string;
  pixKeyEnc: string | null;
  pixKeyMask: string | null;
}

export interface FlaggedPayment {
  id: string;
  tenantId: string;
  kind: 'plan' | 'avulso';
  cycle: 'monthly' | 'annual' | null;
  /** What was really charged. */
  paidCents: number;
  refundedCents: number;
  paidAt: Date | null;
  eligible: boolean;
  /** The rates and deadlines in force when it was confirmed. */
  rules: ReferralTerms | null;
}

export interface Referral {
  id: string;
  referrerUserId: string;
  referredUserId: string;
  firstPaymentAt: Date | null;
  firstPlanPaymentId: string | null;
}

export interface NewCommission {
  referral: Referral;
  paymentId: string;
  kind: CommissionKind;
  baseCents: number;
  firstPercent: number;
  recurringPercent: number;
  amountCents: number;
  reversedCents: number;
  paidAt: Date;
  availableAt: Date;
}

export type PayoutStatus = 'requested' | 'paid' | 'rejected';

export interface Payout {
  id: string;
  referrerUserId: string;
  amountCents: number;
  pixKeyEnc: string;
  pixKeyMask: string;
  status: PayoutStatus;
  rejectReason: string | null;
  requestedAt: Date;
  decidedAt: Date | null;
}

export interface ReferredPerson {
  id: string;
  name: string | null;
  signedUpAt: Date;
  firstPaymentAt: Date | null;
  commissionCents: number;
}

export interface CommissionEntry {
  id: string;
  referredName: string | null;
  kind: CommissionKind;
  paidAt: Date;
  availableAt: Date;
  amountCents: number;
  reversedCents: number;
  payoutStatus: PayoutStatus | null;
}

export interface AdminPayout extends Payout {
  name: string | null;
  email: string | null;
  payingReferrals: number;
}

export interface AdminCommission {
  id: string;
  referrerEmail: string | null;
  referredEmail: string | null;
  kind: CommissionKind;
  provider: string | null;
  paidAt: Date;
  amountCents: number;
  reversedCents: number;
  cancelReason: string | null;
  /** `paidAt` with the database's full precision, for the next page. */
  sortKey: string;
}

/** Where the previous page of commissions stopped. */
export interface CommissionPosition {
  paidAt: string;
  id: string;
}

export interface AdminTotals {
  waitingCount: number;
  waitingCents: number;
  paidThisMonthCents: number;
  paidThisMonthCount: number;
  pendingReleaseCents: number;
}

/**
 * Everything the referral program stores. Reads run with the caller's database scope (a person
 * only ever sees their own rows); writes must run inside `write`.
 */
export abstract class ReferralRepository {
  /** One transaction in the system context: the only one allowed to write. */
  abstract write<T>(work: () => Promise<T>): Promise<T>;
  /** Serializes everything that changes one person's balance. Call inside `write`. */
  abstract lockPerson(userId: string): Promise<void>;

  abstract participant(userId: string): Promise<ReferralParticipant | null>;
  abstract referrerByCode(
    code: string,
  ): Promise<{ id: string; email: string } | null>;
  abstract createParticipant(
    userId: string,
    code: string,
    termsVersion: string,
  ): Promise<void>;
  abstract recordAcceptance(userId: string, version: string): Promise<void>;
  abstract savePixKey(
    userId: string,
    encrypted: string,
    mask: string,
  ): Promise<void>;

  /** Keeps the first referrer of a person; later calls change nothing. */
  abstract createReferral(
    referrerUserId: string,
    referredUserId: string,
  ): Promise<void>;
  /**
   * The person a workspace belongs to, or null when it no longer exists. Call inside `write`: the
   * database hides other people's workspaces from everyone else.
   */
  abstract ownerOfWorkspace(tenantId: string): Promise<string | null>;
  /** Locks the row: two payments of the same person cannot both be "the first". */
  abstract lockReferralOf(referredUserId: string): Promise<Referral | null>;
  abstract saveMilestones(
    referralId: string,
    firstPaymentAt: Date,
    firstPlanPaymentId: string | null,
  ): Promise<void>;
  abstract counts(
    referrerUserId: string,
  ): Promise<{ signups: number; paying: number }>;
  abstract referredBy(
    referrerUserId: string,
    limit: number,
  ): Promise<ReferredPerson[]>;

  abstract flaggedPayments(limit: number): Promise<string[]>;
  /** Null when it was already handled or another process holds it. */
  abstract lockFlaggedPayment(id: string): Promise<FlaggedPayment | null>;
  abstract clearPaymentFlag(id: string): Promise<void>;

  abstract commissionOfPayment(paymentId: string): Promise<{
    id: string;
    referrerUserId: string;
    amountCents: number;
  } | null>;
  /**
   * True when another monthly Pix plan payment of the same workspace, plan and price, less than
   * `days` apart from this one, already earned a commission: it is the same billing cycle.
   */
  abstract cycleAlreadyEarned(
    paymentId: string,
    days: number,
  ): Promise<boolean>;
  abstract createCommission(commission: NewCommission): Promise<void>;
  /** Leaves a commission an admin cancelled as it is. */
  abstract setReversed(id: string, reversedCents: number): Promise<void>;
  abstract commissionOwner(id: string): Promise<string | null>;
  /** The amount cancelled, or null when it was already cancelled. */
  abstract cancelCommission(id: string, reason: string): Promise<number | null>;
  abstract commissionsBy(
    referrerUserId: string,
    limit: number,
  ): Promise<CommissionEntry[]>;
  /** Newest payment first, starting after `after`. */
  abstract adminCommissions(
    limit: number,
    after: CommissionPosition | null,
  ): Promise<AdminCommission[]>;

  abstract balance(userId: string, now: Date): Promise<ReferralBalance>;
  abstract payoutsBy(userId: string, limit: number): Promise<Payout[]>;
  abstract payoutByKey(
    userId: string,
    idempotencyKey: string,
  ): Promise<Payout | null>;
  abstract payout(id: string): Promise<Payout | null>;
  /** Creates the request and ties to it every commission already released. */
  abstract createPayout(payout: {
    userId: string;
    amountCents: number;
    pixKeyEnc: string;
    pixKeyMask: string;
    idempotencyKey: string;
    now: Date;
  }): Promise<Payout>;
  /**
   * Moves a waiting payout to `paid` or `rejected`, never one of the actor's own. Null when
   * nothing changed. A refusal unties its commissions, so the balance returns.
   */
  abstract decidePayout(
    id: string,
    status: 'paid' | 'rejected',
    reason: string | null,
    actorUserId: string,
  ): Promise<Payout | null>;
  abstract adminPayouts(open: boolean, limit: number): Promise<AdminPayout[]>;
  abstract adminTotals(now: Date): Promise<AdminTotals>;
  /**
   * Of the payouts given, the ones where someone referred has a company with the same CPF/CNPJ as
   * a company of the referrer, or as the Pix key of the request.
   */
  abstract payoutsSharingDocument(
    payouts: Array<{
      id: string;
      referrerUserId: string;
      pixDocument: string | null;
    }>,
  ): Promise<string[]>;
}
