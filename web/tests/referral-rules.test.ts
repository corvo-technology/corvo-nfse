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

  it.each([["an error answer", () => answers({}, 503)], ["no answer", () => api.mockRejectedValue(new Error("down"))], ["a strange body", () => answers({ nope: true })]])("is not 'off' on %s: the page fails and the links stay", async (_name, fail) => {
    answers({ data: rules });
    expect(await requireReferralRules()).toEqual(rules);
    fail();
    await expect(requireReferralRules()).rejects.toThrow();
    expect(await fetchReferralRules()).toEqual(rules);
  });

  it("does not break the build", async () => {
    vi.stubEnv("NEXT_PHASE", "phase-production-build");
    api.mockRejectedValue(new Error("down"));
    expect(await requireReferralRules()).toBeNull();
  });
});
