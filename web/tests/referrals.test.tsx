// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReferralLinkCard } from "@/components/referrals/link-card";
import { ReferralTermsContent, REFERRAL_TERMS_SECTIONS } from "@/components/referrals/terms-content";
import pt from "@/messages/pt.json";

const rules = { enabled: true, firstPaymentPercent: 40, recurringPercent: 5, commissionMonths: 6, holdDays: 15, minPayoutCents: 5000, attributionDays: 7, termsVersion: "2026-12-22" };
const api = vi.hoisted(() => ({ acceptAndGetCode: vi.fn() }));
vi.mock("@/lib/referrals", async (original) => ({
  ...(await original<typeof import("@/lib/referrals")>()),
  referrals: api,
}));
const fetchRules = vi.hoisted(() => vi.fn());
vi.mock("@/lib/referral-rules", () => ({ fetchReferralRules: fetchRules }));

const writeText = vi.fn();
const withIntl = (node: React.ReactNode) => <NextIntlClientProvider locale="pt" messages={pt}>{node}</NextIntlClientProvider>;
const card = (code: string | null) => render(withIntl(<ReferralLinkCard code={code} termsVersion="v1" termsHref="/terms" />));
const field = () => screen.getByRole("textbox", { name: "Seu link de indicação" }) as HTMLInputElement;

beforeEach(() => {
  api.acceptAndGetCode.mockReset();
  writeText.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
});
afterEach(cleanup);

describe("copy my link", () => {
  it("has no link before the acceptance, and says what copying means", () => {
    card(null);
    expect(field().value).toBe("");
    expect(field().placeholder).toBe("Clique em Copiar meu link para criar o seu");
    expect(screen.getByRole("link", { name: "termos do programa" }).getAttribute("href")).toBe("/terms");
  });

  it("records the acceptance first, then shows and copies the link", async () => {
    api.acceptAndGetCode.mockResolvedValue({ code: "abcdefghjkmn" });
    card(null);
    fireEvent.click(screen.getByRole("button", { name: "Copiar meu link" }));
    await screen.findByRole("button", { name: "Link copiado" });
    expect(api.acceptAndGetCode).toHaveBeenCalledWith("v1");
    const link = `${window.location.origin}/r/abcdefghjkmn`;
    expect(writeText).toHaveBeenCalledWith(link);
    expect(field().value).toBe(link);
  });

  it("copies nothing when the acceptance cannot be recorded", async () => {
    api.acceptAndGetCode.mockRejectedValue(new Error("down"));
    card(null);
    fireEvent.click(screen.getByRole("button", { name: "Copiar meu link" }));
    await screen.findByRole("alert");
    expect(writeText).not.toHaveBeenCalled();
    expect(field().value).toBe("");
  });

  it("does not record again when the version in force was already accepted", async () => {
    card("abcdefghjkmn");
    fireEvent.click(screen.getByRole("button", { name: "Copiar meu link" }));
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    expect(api.acceptAndGetCode).not.toHaveBeenCalled();
  });
});

describe("program terms", () => {
  it("shows the version and takes every value from the rules", () => {
    const { container } = render(withIntl(<ReferralTermsContent rules={rules} />));
    const text = container.textContent ?? "";
    expect(text).toContain("Versão 2026-12-22 · vigente desde 22 de dezembro de 2026");
    for (const value of ["40%", "5%", "6 meses", "15 dias", "R$ 50,00"]) expect(text.replace(/\u00a0/g, " ")).toContain(value);
    expect(container.querySelectorAll("section")).toHaveLength(REFERRAL_TERMS_SECTIONS.length);
  });
});

describe("/r/[code]", () => {
  const open = async (code: string, cookie?: string) => {
    const { GET } = await import("@/app/r/[code]/route");
    return GET(new NextRequest(`http://localhost/r/${code}?next=https://example.test`, cookie ? { headers: { cookie } } : undefined), { params: Promise.resolve({ code }) });
  };
  beforeEach(() => fetchRules.mockReset().mockResolvedValue(rules));

  it("remembers the code and goes to a fixed page of this site", async () => {
    const response = await open("abcdefghjkmn");
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("/");
    const cookie = response.headers.get("set-cookie") ?? "";
    expect(cookie).toContain("corvo_ref=abcdefghjkmn");
    expect(cookie).toContain(`Max-Age=${7 * 86400}`);
    expect(cookie).toMatch(/HttpOnly/i);
  });

  it.each([
    ["a second link (the first one wins)", "abcdefghjkmn", "corvo_ref=zzzzzzzzzzzz", true],
    ["a malformed code", "..%2F..", undefined, true],
    ["the program off", "abcdefghjkmn", undefined, false],
  ])("stores nothing for %s", async (_name, code, cookie, enabled) => {
    if (!enabled) fetchRules.mockResolvedValue(null);
    const response = await open(code, cookie);
    expect(response.headers.get("location")).toBe("/");
    expect(response.headers.get("set-cookie")).toBeNull();
  });
});

describe("the proxy and the referral cookie", () => {
  const upstream = vi.fn();
  beforeEach(() => {
    upstream.mockReset().mockResolvedValue(new Response("{}", { headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", upstream);
  });
  afterEach(() => vi.unstubAllGlobals());

  const forwarded = async (route: string, method: "GET" | "POST") => {
    const handlers = await import("@/app/api/proxy/[...path]/route");
    const request = new NextRequest(`http://localhost:4000/api/proxy/v1/${route}`, {
      method,
      headers: { cookie: "corvo_ref=abcdefghjkmn; other=1; gf_session_dev=s", origin: "http://localhost:4000", "content-type": "application/json" },
      ...(method === "POST" ? { body: "{}" } : {}),
    });
    await handlers[method](request, { params: Promise.resolve({ path: ["v1", ...route.split("/")] }) });
    return (upstream.mock.lastCall?.[1] as { headers: Headers }).headers.get("cookie");
  };

  it.each([["auth/magic-link/verify", "POST"], ["auth/oauth/google/callback", "GET"]] as const)("sends it where an account is created: %s", async (route, method) => {
    expect(await forwarded(route, method)).toBe("corvo_ref=abcdefghjkmn; gf_session_dev=s");
  });

  it("keeps it from every other call", async () => {
    expect(await forwarded("referrals/me", "GET")).toBe("gf_session_dev=s");
  });
});
