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

/** The last answer of the API, on or off. Keeps the links in place through a failure. */
let lastKnown: ReferralRules | null = null;

/**
 * Null when the program does not exist (no API, self-hosted) or is off; `undefined` when the API
 * could not be read, which says nothing about the program. Cached for `revalidate` seconds.
 */
async function readReferralRules(revalidate: number): Promise<ReferralRules | null | undefined> {
  const configured = process.env.API_BASE_URL || (process.env.NODE_ENV !== "production" ? "http://localhost:3000" : undefined);
  if (!configured) return null;
  try {
    const response = await fetch(new URL("/v1/public/referrals", configured), {
      headers: { accept: "application/json" },
      next: { revalidate },
      signal: AbortSignal.timeout(3_000),
    } as RequestInit);
    // A self-hosted API has no such route.
    if (response.status === 404) return null;
    if (!response.ok) return undefined;
    const { data } = (await response.json()) as { data?: ReferralRules };
    if (typeof data?.enabled !== "boolean") return undefined;
    return data.enabled ? data : null;
  } catch {
    return undefined;
  }
}

/** For links and the referral cookie: never throws, and a failure keeps the last known answer. */
export async function fetchReferralRules(revalidate = 60): Promise<ReferralRules | null> {
  const rules = await readReferralRules(revalidate);
  if (rules !== undefined) lastKnown = rules;
  return lastKnown;
}

/**
 * For the program pages, where null means a 404. A failure throws instead, so the revalidation
 * fails and the page already published stays. A build cannot fail for it: there it reads as off
 * until the first revalidation.
 */
export async function requireReferralRules(): Promise<ReferralRules | null> {
  const rules = await readReferralRules(60);
  if (rules !== undefined) return (lastKnown = rules);
  if (process.env.NEXT_PHASE === "phase-production-build") return null;
  throw new Error("The referral program rules could not be read");
}

/** Forget the remembered answer (tests only). */
export function resetReferralRulesCache(): void {
  lastKnown = null;
}
