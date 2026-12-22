/** The rules in force of the referral program (`GET /v1/public/referrals`); nothing about anyone. */
export interface ReferralRules {
  enabled: boolean;
  firstPaymentPercent: number;
  recurringPercent: number;
  commissionMonths: number;
  holdDays: number;
  minPayoutCents: number;
  attributionDays: number;
  termsVersion: string;
}

/**
 * Server-side read of the rules, cached for about 60 seconds (`revalidate` says otherwise). Null when the program does not exist
 * (self-hosted), is off, or the API cannot be read: pages then behave as if there were no program.
 */
export async function fetchReferralRules(revalidate = 60): Promise<ReferralRules | null> {
  const configured = process.env.API_BASE_URL || (process.env.NODE_ENV !== "production" ? "http://localhost:3000" : undefined);
  if (!configured) return null;
  try {
    const response = await fetch(new URL("/v1/public/referrals", configured), {
      headers: { accept: "application/json" },
      next: { revalidate },
      signal: AbortSignal.timeout(3_000),
    } as RequestInit);
    if (!response.ok) return null;
    const body = (await response.json()) as { data?: ReferralRules };
    return body.data?.enabled === true ? body.data : null;
  } catch {
    return null;
  }
}
