import { PLANS } from "@/lib/plans-catalog";

export const REFERRAL_PATH = "/referrals";
export const REFERRAL_TERMS_PATH = "/referral-terms";
/** Where signing up (or in) from the program page lands: the dashboard page with the link. */
export const REFERRAL_SIGNUP_HREF = "/login?mode=signup&next=%2Fapp%2Freferrals";

type Rates = { firstPaymentPercent: number; recurringPercent: number };

/** One percent for every payment: the texts say a single sentence and the chart has no first month. */
export const isFlatRate = (rules: Rates) => rules.firstPaymentPercent === rules.recurringPercent;

/** The message that describes the rates in force: `<key>Flat` when both are the same (`{first}`). */
export function rateMessageKey<K extends string>(rules: Rates, key: K): K | `${K}Flat` {
  return isFlatRate(rules) ? `${key}Flat` : key;
}

const EXAMPLE_MONTHLY_CENTS = PLANS.find((plan) => plan.slug === "equipe")!.monthlyCents;

/**
 * The illustrative example of the program page: a referred person on the monthly Equipe plan, for
 * one year at most. Same rounding as the API (down, per payment).
 */
export function referralExample(rules: { firstPaymentPercent: number; recurringPercent: number; commissionMonths: number }, monthlyCents = EXAMPLE_MONTHLY_CENTS) {
  const months = Math.min(12, rules.commissionMonths);
  const bars = Array.from({ length: months }, (_, month) => Math.floor((monthlyCents * (month === 0 ? rules.firstPaymentPercent : rules.recurringPercent)) / 100));
  return { monthlyCents, months, bars, totalCents: bars.reduce((sum, value) => sum + value, 0) };
}

/**
 * Commission of a first annual plan, paid at once: one twelfth earns the first percent and the rest
 * the recurring one. Same rounding as the API (down, once).
 */
export function annualCommissionCents(rules: Rates, totalCents: number): number {
  const firstBase = Math.floor(totalCents / 12);
  return Math.floor((firstBase * rules.firstPaymentPercent + (totalCents - firstBase) * rules.recurringPercent) / 100);
}
