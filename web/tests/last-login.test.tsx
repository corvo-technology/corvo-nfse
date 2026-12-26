// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import LoginPage from "@/app/(dashboard)/(auth)/login/page";
import { promotePendingLogin } from "@/lib/last-login";
import messages from "@/messages/en.json";

const mocks = vi.hoisted(() => ({ providers: vi.fn(), magicLinkRequest: vi.fn(), verifyCode: vi.fn(), query: "" }));
vi.mock("@/lib/api", async (original) => {
  const real = await original<typeof import("@/lib/api")>();
  return { ...real, auth: { ...real.auth, oauthProviders: mocks.providers, magicLinkRequest: mocks.magicLinkRequest } };
});
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ verifyCode: mocks.verifyCode, refreshSession: vi.fn(), isAuthenticated: false }) }));
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(mocks.query),
  useRouter: () => ({ replace: vi.fn() }),
}));

const LAST = "corvo_last_login";
const PENDING = "corvo_pending_login";
const renderLogin = () => render(<NextIntlClientProvider locale="en" messages={messages}><LoginPage /></NextIntlClientProvider>);
const button = (name: RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement;
const badges = () => screen.queryAllByText("Last used");
const title = () => screen.getByRole("heading", { level: 1 }).textContent;
async function renderWithProviders() {
  renderLogin();
  await waitFor(() => expect(button(/Google/).disabled).toBe(false));
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  mocks.query = "";
  mocks.providers.mockResolvedValue({ google: true, github: true });
  mocks.magicLinkRequest.mockResolvedValue({
    challengeId: "challenge-1",
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
    resendAvailableAt: new Date(Date.now() - 1_000).toISOString(),
  });
  mocks.verifyCode.mockResolvedValue(undefined);
  Object.defineProperty(window, "location", { configurable: true, value: { ...window.location, assign: vi.fn() } });
});
afterEach(cleanup);

describe("login: last used badge", () => {
  it.each([
    ["google", /Sign in with Google Last used/],
    ["github", /Sign in with GitHub Last used/],
    ["email", /Send code Last used/],
  ])("marks only the %s button, as part of its accessible name", async (method, name) => {
    localStorage.setItem(LAST, method);
    await renderWithProviders();
    expect(button(name)).toBeTruthy();
    expect(badges()).toHaveLength(1);
  });

  it.each([null, "facebook", "ana@example.com"])("shows nothing and opens on sign up when the stored value is %s", async (value) => {
    if (value) localStorage.setItem(LAST, value);
    await renderWithProviders();
    expect(title()).toBe("Create your account");
    fireEvent.click(button(/^Sign in$/));
    await screen.findByRole("button", { name: "Sign in with Google" });
    expect(badges()).toHaveLength(0);
  });

  it("works without the badge when storage throws", async () => {
    const blocked = () => { throw new Error("blocked"); };
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(blocked);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(blocked);
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(blocked);
    mocks.query = "mode=login&error=oauth_failed";
    await renderWithProviders();
    fireEvent.click(button(/Google/));
    expect(window.location.assign).toHaveBeenCalled();
    expect(badges()).toHaveLength(0);
    expect(() => promotePendingLogin()).not.toThrow();
  });

  it("is not shown on the sign up tab, and the tab picked by hand stays", async () => {
    localStorage.setItem(LAST, "google");
    await renderWithProviders();
    expect(title()).toBe("Sign in to Corvo");
    fireEvent.click(button(/Create account/));
    await screen.findByRole("button", { name: "Sign up with Google" });
    expect(badges()).toHaveLength(0);
  });

  it.each([
    ["signup", /^Create account$/],
    ["login", /^Sign in$/],
  ])("keeps the form and the focus when the active %s tab is clicked", async (query, tab) => {
    mocks.query = `mode=${query}`;
    await renderWithProviders();
    const field = screen.getByPlaceholderText(/email/i) as HTMLInputElement;
    fireEvent.change(field, { target: { value: "ana@example.com" } });
    field.focus();
    // false means the default action, which moves the focus to the button, was cancelled.
    expect(fireEvent.mouseDown(button(tab))).toBe(false);
    fireEvent.click(button(tab));
    expect(screen.getByPlaceholderText(/email/i)).toBe(field);
    expect(field.value).toBe("ana@example.com");
    expect(document.activeElement).toBe(field);
  });

  it("is not shown on a provider the server has disabled", async () => {
    localStorage.setItem(LAST, "google");
    mocks.providers.mockResolvedValue({ google: false, github: true });
    renderLogin();
    await waitFor(() => expect(button(/GitHub/).disabled).toBe(false));
    expect(badges()).toHaveLength(0);
  });

  it.each([
    ["mode=signup", "Create your account"],
    ["mode=login", "Sign in to Corvo"],
  ])("lets ?%s decide the tab", async (query, expected) => {
    if (query === "mode=signup") localStorage.setItem(LAST, "google");
    mocks.query = query;
    await renderWithProviders();
    expect(title()).toBe(expected);
  });
});

describe("login: what gets remembered", () => {
  it("keeps a social click pending until the session is confirmed", async () => {
    await renderWithProviders();
    fireEvent.click(button(/GitHub/));
    expect(sessionStorage.getItem(PENDING)).toBe("github");
    expect(localStorage.getItem(LAST)).toBeNull();
  });

  it("drops the pending method when the provider sends the person back with an error", async () => {
    sessionStorage.setItem(PENDING, "google");
    mocks.query = "error=oauth_denied";
    await renderWithProviders();
    expect(sessionStorage.getItem(PENDING)).toBeNull();
    expect(localStorage.getItem(LAST)).toBeNull();
  });

  async function submitCode() {
    mocks.query = "mode=login";
    renderLogin();
    fireEvent.change(screen.getByPlaceholderText(/email/i), { target: { value: "ana@example.com" } });
    fireEvent.click(button(/Send code/));
    fireEvent.change(await screen.findByLabelText("Enter the code"), { target: { value: "123456" } });
    await waitFor(() => expect(mocks.verifyCode).toHaveBeenCalled());
  }

  it("remembers the email code once verified, over an abandoned social click", async () => {
    sessionStorage.setItem(PENDING, "google");
    await submitCode();
    await waitFor(() => expect(localStorage.getItem(LAST)).toBe("email"));
    expect(sessionStorage.getItem(PENDING)).toBeNull();
    expect(localStorage.length).toBe(1);
  });

  it("remembers nothing when the code is rejected", async () => {
    mocks.verifyCode.mockRejectedValue(new Error("wrong code"));
    await submitCode();
    await screen.findByRole("alert");
    expect(localStorage.getItem(LAST)).toBeNull();
  });
});
