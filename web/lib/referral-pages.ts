export const REFERRAL_PATH = "/referrals";
export const REFERRAL_TERMS_PATH = "/referral-terms";
/** Where signing up (or in) from the program page lands: the dashboard page with the link. */
export const REFERRAL_SIGNUP_HREF = "/login?mode=signup&next=%2Fapp%2Freferrals";

/**
 * The illustrative example of the program page: a customer paying `monthlyCents` every month, for
 * one year at most. Same rounding as the API (down, per payment).
 */
export function referralExample(rules: { firstPaymentPercent: number; recurringPercent: number; commissionMonths: number }, monthlyCents = 10_000) {
  const months = Math.min(12, rules.commissionMonths);
  const bars = Array.from({ length: months }, (_, month) => Math.floor((monthlyCents * (month === 0 ? rules.firstPaymentPercent : rules.recurringPercent)) / 100));
  return { monthlyCents, months, bars, totalCents: bars.reduce((sum, value) => sum + value, 0) };
}
