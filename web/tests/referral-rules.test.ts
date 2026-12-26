import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchReferralRules, requireReferralRules, resetReferralRulesCache } from "@/lib/referral-rules";

const rules = { enabled: true, firstPaymentPercent: 30, recurringPercent: 10, commissionMonths: 12, holdDays: 30, minPayoutCents: 2000, attributionDays: 30, termsVersion: "2026-12-22" };
const api = vi.fn();
const answers = (body: unknown, status = 200) => api.mockResolvedValue(new Response(JSON.stringify(body), { status }));

beforeEach(() => {
  resetReferralRulesCache();
  api.mockReset();
  vi.stubGlobal("fetch", api);
  vi.stubEnv("API_BASE_URL", "http://api.test");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("reading the referral rules", () => {
  it.each([["off", { data: { ...rules, enabled: false } }, 200], ["a self-hosted API", {}, 404]])("is a plain null when the program is %s", async (_name, body, status) => {
    answers(body, status);
    expect(await requireReferralRules()).toBeNull();
    expect(await fetchReferralRules()).toBeNull();
  });

  const failures = [["an error answer", () => answers({}, 503)], ["no answer", () => api.mockRejectedValue(new Error("down"))], ["a strange body", () => answers({ nope: true })]] as const;

  it.each(failures)("keeps the last known rules on %s", async (_name, fail) => {
    answers({ data: rules });
    expect(await requireReferralRules()).toEqual(rules);
    fail();
    expect(await requireReferralRules()).toEqual(rules);
    expect(await fetchReferralRules()).toEqual(rules);
  });

  it.each(failures)("is an error, not 'off', on %s with nothing known", async (_name, fail) => {
    fail();
    expect(await fetchReferralRules()).toBeNull();
    await expect(requireReferralRules()).rejects.toThrow();
  });

  it("stays off through a failure when the last known answer was off", async () => {
    answers({ data: { ...rules, enabled: false } });
    expect(await requireReferralRules()).toBeNull();
    api.mockRejectedValue(new Error("down"));
    expect(await requireReferralRules()).toBeNull();
  });
});
