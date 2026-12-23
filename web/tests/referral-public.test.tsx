// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import sitemap from "@/app/sitemap";
import { ReferralProgramProvider } from "@/components/referrals/program-context";
import { ReferralSignupBlock } from "@/components/referrals/signup-block";
import { Footer } from "@/components/landing/footer";
import { buildLlmsTxt } from "@/lib/llms";
import { referralExample } from "@/lib/referral-pages";
import { safeNextPath } from "@/lib/safe-next";
import pt from "@/messages/pt.json";

const rules = { enabled: true, firstPaymentPercent: 30, recurringPercent: 10, commissionMonths: 12, holdDays: 30, minPayoutCents: 2000, attributionDays: 30, termsVersion: "2026-12-22" };
const fetchRules = vi.hoisted(() => vi.fn());
vi.mock("@/lib/referral-rules", () => ({ fetchReferralRules: fetchRules, requireReferralRules: fetchRules }));
vi.mock("@/lib/deployment-config", async (original) => ({ ...(await original<typeof import("@/lib/deployment-config")>()), fetchDeploymentConfig: async () => ({ deploymentMode: "cloud" }) }));
const session = vi.hoisted(() => ({ isAuthenticated: false, isLoading: false }));
vi.mock("@/lib/auth", () => ({ useAuth: () => session }));
const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
const api = vi.hoisted(() => ({ summary: vi.fn(), acceptAndGetCode: vi.fn() }));
vi.mock("@/lib/referrals", async (original) => ({ ...(await original<typeof import("@/lib/referrals")>()), referrals: api }));

const withIntl = (node: React.ReactNode) => <NextIntlClientProvider locale="pt" messages={pt}>{node}</NextIntlClientProvider>;
const block = () => render(withIntl(<ReferralSignupBlock termsVersion="v1" termsHref="/pt/referral-terms" signupLabel="Pegar meu link" signupPrompt="Basta ter uma conta grátis na Corvo." />));

beforeEach(() => {
  session.isAuthenticated = false;
  api.summary.mockReset();
  api.acceptAndGetCode.mockReset();
  push.mockReset();
  fetchRules.mockReset().mockResolvedValue(rules);
});
afterEach(cleanup);

describe("public copy block", () => {
  it("sends a visitor to sign up and records nothing", () => {
    block();
    expect(screen.getByRole("link", { name: "Pegar meu link" }).getAttribute("href")).toBe("/login?mode=signup&next=%2Fapp%2Freferrals");
    screen.getByRole("button", { name: "Copiar meu link" }).click();
    expect(push).toHaveBeenCalledWith("/login?mode=signup&next=%2Fapp%2Freferrals");
    expect(api.acceptAndGetCode).not.toHaveBeenCalled();
    expect(api.summary).not.toHaveBeenCalled();
    expect(screen.getByText("Basta ter uma conta grátis na Corvo.")).toBeTruthy();
    expect(safeNextPath("/app/referrals")).toBe("/app/referrals");
    expect(screen.getByRole("textbox").getAttribute("placeholder")).toBe("Seu link aparece aqui");
  });

  it("shows the link to someone signed in who already accepted", async () => {
    session.isAuthenticated = true;
    api.summary.mockResolvedValue({ code: "abcdefghjkmn" });
    block();
    await screen.findByDisplayValue(`${window.location.origin}/r/abcdefghjkmn`);
    expect(screen.queryByRole("link", { name: "Pegar meu link" })).toBeNull();
  });
});

describe("program on and off", () => {
  const urls = async () => (await sitemap()).map((entry) => entry.url).filter((url) => url.includes("/referral"));

  it("is in the sitemap, llms.txt and footer only while on", async () => {
    expect(await urls()).toEqual(expect.arrayContaining(["https://www.corvo.tech/pt/referrals", "https://www.corvo.tech/en/referral-terms"]));
    expect(await urls()).toHaveLength(4);
    fetchRules.mockResolvedValue(null);
    expect(await urls()).toEqual([]);
    expect(buildLlmsTxt("pt", null, true)).toContain("/pt/referrals");
    expect(buildLlmsTxt("pt")).not.toContain("/referrals");

    render(withIntl(<Footer />));
    expect(screen.queryByRole("link", { name: "Indique e ganhe" })).toBeNull();
    cleanup();
    render(withIntl(<ReferralProgramProvider enabled><Footer /></ReferralProgramProvider>));
    expect(screen.getByRole("link", { name: "Indique e ganhe" }).getAttribute("href")).toBe("/pt/referrals");
    expect(screen.getByRole("link", { name: "Termos de indicação" }).getAttribute("href")).toBe("/pt/referral-terms");
  });

  it("builds the example from the rates in force", () => {
    expect(referralExample(rules)).toMatchObject({ months: 12, monthlyCents: 11_990, totalCents: 16_786 });
    expect(referralExample({ ...rules, commissionMonths: 3 }).bars).toEqual([3597, 1199, 1199]);
  });
});
