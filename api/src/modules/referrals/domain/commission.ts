export type CommissionKind = 'first_monthly' | 'renewal' | 'annual' | 'avulso';

export interface CommissionRates {
  firstPercent: number;
  recurringPercent: number;
}

export interface Commission {
  kind: CommissionKind;
  /** Percent applied to the first monthly fee (0 when this payment has none). */
  firstPercent: number;
  recurringPercent: number;
  amountCents: number;
}

/**
 * Commission of one payment, in whole cents, rounded down once.
 *
 * `firstPlan` is true while the referred person has not paid a plan yet: the first percent applies
 * to a monthly fee, or to 1/12 of an annual plan (the rest of it earns the recurring percent).
 * One-off notes always earn the recurring percent and do not use up the first one.
 */
export function commissionOf(
  payment: {
    baseCents: number;
    kind: 'plan' | 'avulso';
    cycle: 'monthly' | 'annual' | null;
  },
  firstPlan: boolean,
  rates: CommissionRates,
): Commission {
  const base = Math.max(0, Math.trunc(payment.baseCents));
  const annual = payment.kind === 'plan' && payment.cycle === 'annual';
  const kind: CommissionKind =
    payment.kind === 'avulso'
      ? 'avulso'
      : annual
        ? 'annual'
        : firstPlan
          ? 'first_monthly'
          : 'renewal';
  const firstBase =
    payment.kind === 'plan' && firstPlan
      ? annual
        ? Math.floor(base / 12)
        : base
      : 0;
  const amountCents = Math.floor(
    (firstBase * rates.firstPercent +
      (base - firstBase) * rates.recurringPercent) /
      100,
  );
  return {
    kind,
    firstPercent: firstBase > 0 ? rates.firstPercent : 0,
    recurringPercent: base > firstBase ? rates.recurringPercent : 0,
    amountCents,
  };
}

/** How much of a commission a refund takes back, in proportion to what was returned. */
export function reversedCents(
  commissionCents: number,
  paidCents: number,
  refundedCents: number,
): number {
  if (refundedCents <= 0) return 0;
  if (paidCents <= 0 || refundedCents >= paidCents) return commissionCents;
  const kept = Number(
    (BigInt(commissionCents) * BigInt(paidCents - refundedCents)) /
      BigInt(paidCents),
  );
  return commissionCents - kept;
}
