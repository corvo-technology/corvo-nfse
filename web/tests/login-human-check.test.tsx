// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import LoginPage from "@/app/(dashboard)/(auth)/login/page";
import { ApiError, auth } from "@/lib/api";
import { CLOUD_DEFAULT_CONFIG } from "@/lib/deployment-config";
import { DeploymentConfigProvider } from "@/lib/deployment-config-context";
import en from "@/messages/en.json";
import pt from "@/messages/pt.json";

const mocks = vi.hoisted(() => ({ magicLinkRequest: vi.fn(), refresh: vi.fn() }));
vi.mock("@/lib/api", async (original) => {
  const real = await original<typeof import("@/lib/api")>();
  return { ...real, auth: { ...real.auth, oauthProviders: async () => ({ google: true, github: true }), magicLinkRequest: mocks.magicLinkRequest } };
});
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ verifyCode: vi.fn(), refreshSession: vi.fn(), isAuthenticated: false }) }));
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));
const router = { replace: vi.fn(), refresh: mocks.refresh };
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams("mode=login"), useRouter: () => router }));
// Step changes without the exit animation, whose frame loop does not survive fake timers.
vi.mock("motion/react", () => ({
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  motion: {
    div: ({ children, className, role }: React.HTMLAttributes<HTMLDivElement>) => <div className={className} role={role}>{children}</div>,
    span: ({ className }: React.HTMLAttributes<HTMLSpanElement>) => <span className={className} />,
  },
}));
vi.mock("@/components/MetaPixel", () => ({ trackMeta: vi.fn() }));

const SCRIPT = 'script[src^="https://challenges.cloudflare.com/turnstile/"]';
type Options = Record<string, (value?: string) => void> & { action: string; appearance: string; language: string };

/** A Turnstile that hands out one numbered proof per challenge. */
function fakeTurnstile({ solve = true } = {}) {
  let count = 0;
  const widgets: Options[] = [];
  const issue = (options: Options) => { if (solve) queueMicrotask(() => options.callback(`proof-${++count}`)); };
  window.turnstile = {
    render: (_element, options) => { widgets.push(options as Options); issue(options as Options); return String(widgets.length - 1); },
    reset: vi.fn((id: string) => issue(widgets[Number(id)])),
    remove: vi.fn(),
  };
  return widgets;
}

const challenge = () => ({ challengeId: "c", expiresAt: new Date(Date.now() + 600_000).toISOString(), resendAvailableAt: new Date(Date.now() - 1_000).toISOString() });
const tick = (ms = 1_000) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const click = async (name: string | RegExp) => { await act(async () => { fireEvent.click(screen.getByRole("button", { name })); }); await tick(); };

async function open({ on = true, locale = "en" as "en" | "pt" } = {}) {
  const messages = locale === "pt" ? pt : en;
  render(
    <NextIntlClientProvider locale={locale} messages={messages}>
      <DeploymentConfigProvider config={{ ...CLOUD_DEFAULT_CONFIG, turnstileSiteKey: "site-key", turnstileLogin: on }}>
        <LoginPage />
      </DeploymentConfigProvider>
    </NextIntlClientProvider>,
  );
  await tick();
  fireEvent.change(screen.getByPlaceholderText(messages.Login.emailPlaceholder), { target: { value: "ana@example.com" } });
}
const email = () => (screen.getByPlaceholderText(en.Login.emailPlaceholder) as HTMLInputElement).value;
const send = en.Login.magicLink.sendCode;

beforeEach(() => {
  vi.useFakeTimers();
  mocks.magicLinkRequest.mockReset().mockImplementation(async () => challenge());
  mocks.refresh.mockReset();
});
afterEach(() => { cleanup(); delete window.turnstile; document.head.innerHTML = ""; vi.useRealTimers(); });

describe("login with the check off", () => {
  it("does not load Turnstile and sends no proof", async () => {
    await open({ on: false });
    await click(send);
    expect(document.querySelector(SCRIPT)).toBeNull();
    expect(mocks.magicLinkRequest).toHaveBeenCalledWith("ana@example.com", undefined);
  });
});

describe("login with the check on", () => {
  it.each([["en", "en"], ["pt", "pt-br"]] as const)("asks only when needed, in the page's language (%s)", async (locale, language) => {
    const widgets = fakeTurnstile();
    await open({ locale });
    expect(widgets[0]).toMatchObject({ action: "login", appearance: "interaction-only", language });
  });

  it("sends a proof, and a new one for every new code", async () => {
    const widgets = fakeTurnstile();
    await open();
    await click(send);
    expect(mocks.magicLinkRequest).toHaveBeenLastCalledWith("ana@example.com", "proof-1");
    expect(widgets.length).toBe(1);
    await click(en.Login.magicLink.resend);
    await click(en.Login.magicLink.resend);
    const proofs = mocks.magicLinkRequest.mock.calls.map((call) => call[1]);
    expect(proofs).toHaveLength(3);
    expect(new Set(proofs).size).toBe(3);
  });

  it("waits for a proof that is not there yet, showing the loading text", async () => {
    const widgets = fakeTurnstile({ solve: false });
    await open();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: send })); });
    expect(screen.getByRole("button", { name: en.Login.magicLink.sending })).toBeTruthy();
    expect(mocks.magicLinkRequest).not.toHaveBeenCalled();
    await act(async () => { widgets[0].callback("late"); });
    await tick();
    expect(mocks.magicLinkRequest).toHaveBeenCalledWith("ana@example.com", "late");
  });

  it("gives up after 10 seconds, keeps the e-mail and tries again", async () => {
    const widgets = fakeTurnstile({ solve: false });
    await open();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: send })); });
    await tick(10_000);
    expect(screen.getByRole("alert").textContent).toContain(en.Login.errors.humanCheck);
    expect(email()).toBe("ana@example.com");
    expect(screen.getByRole("button", { name: en.Login.signInWithGoogle })).toHaveProperty("disabled", false);
    expect(mocks.magicLinkRequest).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: en.Login.errors.retryCheck })); });
    await act(async () => { widgets[0].callback("again"); });
    await tick();
    expect(mocks.magicLinkRequest).toHaveBeenCalledWith("ana@example.com", "again");
  });

  it("gives a person who has a box to tick more than 10 seconds", async () => {
    const widgets = fakeTurnstile({ solve: false });
    await open();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: send })); });
    await act(async () => { widgets[0]["before-interactive-callback"](); });
    await tick(30_000);
    expect(screen.queryByRole("alert")).toBeNull();
    await act(async () => { widgets[0].callback("ticked"); });
    await tick();
    expect(mocks.magicLinkRequest).toHaveBeenCalledWith("ana@example.com", "ticked");
  });

  it("says what to do when the script is blocked, and loads it again on retry", async () => {
    await open();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: send })); });
    await act(async () => { document.querySelector(SCRIPT)!.dispatchEvent(new Event("error")); });
    await tick();
    expect(screen.getByRole("alert").textContent).toContain(en.Login.errors.humanCheck);
    expect(email()).toBe("ana@example.com");
    expect(document.querySelector(SCRIPT)).toBeNull();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: en.Login.errors.retryCheck })); });
    expect(document.querySelector(SCRIPT)).not.toBeNull();
    fakeTurnstile();
    await act(async () => { document.querySelector(SCRIPT)!.dispatchEvent(new Event("load")); });
    await tick();
    expect(mocks.magicLinkRequest).toHaveBeenCalledWith("ana@example.com", "proof-1");
  });

  it("keeps the e-mail when the API refuses the proof", async () => {
    fakeTurnstile();
    mocks.magicLinkRequest.mockRejectedValueOnce(new ApiError(403, "Invalid", "HUMAN_VERIFICATION_INVALID"));
    await open();
    await click(send);
    expect(screen.getByRole("alert").textContent).toContain(en.Login.errors.humanCheck);
    expect(email()).toBe("ana@example.com");
    await click(en.Login.errors.retryCheck);
    expect(mocks.magicLinkRequest).toHaveBeenLastCalledWith("ana@example.com", "proof-2");
  });

  it("reads the config again when the page did not know the check was on", async () => {
    mocks.magicLinkRequest.mockRejectedValueOnce(new ApiError(403, "Required", "HUMAN_VERIFICATION_REQUIRED"));
    await open({ on: false });
    await click(send);
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: en.Login.errors.retryCheck })).toBeTruthy();
  });
});

describe("magicLinkRequest", () => {
  it("sends the proof in the x-turnstile-token header, only when there is one", async () => {
    const real = (await vi.importActual<typeof import("@/lib/api")>("@/lib/api")).auth;
    const fetchMock = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ data: challenge() }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await real.magicLinkRequest("ana@example.com", "proof");
    await real.magicLinkRequest("ana@example.com");
    expect(fetchMock.mock.calls.map((call) => new Headers(call[1]?.headers).get("x-turnstile-token"))).toEqual(["proof", null]);
    vi.unstubAllGlobals();
    expect(auth.magicLinkRequest).toBe(mocks.magicLinkRequest);
  });
});
