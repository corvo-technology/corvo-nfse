// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BottomBar } from "@/components/dashboard/bottom-bar";
import { Sidebar } from "@/components/dashboard/sidebar";
import { Topbar } from "@/components/dashboard/topbar";
import { SupportContactsProvider } from "@/lib/support-contacts-context";
import { readSupportContacts } from "@/lib/support-contacts";
import en from "@/messages/en.json";
import pt from "@/messages/pt.json";

const state = vi.hoisted(() => ({
  permissions: [] as string[],
  profile: null as { name: string; email: string } | null,
  env: "test" as "test" | "live",
  logout: vi.fn(),
  replace: vi.fn(),
  switchEnv: vi.fn(),
}));

vi.mock("next/navigation", () => ({ usePathname: () => "/app", useRouter: () => ({ replace: state.replace, push: vi.fn() }) }));
vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  billing: { plan: vi.fn().mockResolvedValue(null) },
  setFiscalEnvironment: vi.fn(),
}));
vi.mock("@/lib/use-referral-menu", () => ({ useReferralMenu: () => false }));
vi.mock("@/components/dashboard/workspace-switcher", () => ({ WorkspaceSwitcher: () => null }));
vi.mock("@/lib/auth", () => ({
  useAuth: () => ({
    can: (permission: string) => state.permissions.includes(permission),
    tenantId: "t1", isPlatformAdmin: false, profile: state.profile,
    fiscalEnvironment: state.env, switchFiscalEnvironment: state.switchEnv, switchTenant: vi.fn(), logout: state.logout,
  }),
}));

const ALL = ["nfse.invoices.view", "nfse.invoices.issue", "nfse.companies.view", "nfe.documents.view", "nfe.documents.issue"];
const wrap = (node: React.ReactNode) => render(
  <NextIntlClientProvider locale="en" messages={en}>
    <SupportContactsProvider contacts={readSupportContacts({ SUPPORT_EMAIL: "help@example.com" })}>{node}</SupportContactsProvider>
  </NextIntlClientProvider>,
);

beforeEach(() => {
  state.permissions = [...ALL];
  state.profile = { name: "Maria Example", email: "maria@example.com" };
  state.env = "test";
  state.logout.mockReset().mockResolvedValue(undefined);
  state.replace.mockReset();
  state.switchEnv.mockReset();
});
afterEach(cleanup);

describe("menu groups", () => {
  const show = () => wrap(<Sidebar activePath="/app/companies" open onClose={() => undefined} />);

  it("groups the items, in order, and marks the current one", () => {
    state.permissions = [...ALL, "integrations.view", "api_keys.manage", "webhooks.view", "billing.view", "billing.payments.view", "settings.manage"];
    show();
    const hrefs = (list: HTMLElement) => within(list).getAllByRole("link").map((l) => l.getAttribute("href"));
    expect(hrefs(screen.getByRole("list", { name: "For developers" }))).toEqual(["/app/api-keys", "/app/webhooks", "/app/agents"]);
    expect(hrefs(screen.getByRole("list", { name: "Account" }))).toEqual(["/app/billing", "/app/members", "/app/settings"]);
    expect(screen.getByRole("link", { name: "Companies" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("link", { name: "Home" }).getAttribute("aria-current")).toBeNull();
  });

  it("leaves out the label of a group with nothing to show", () => {
    state.permissions = [];
    show();
    expect(screen.queryByText("Account")).toBeNull();
    // AI agents is open to everyone, so the developers group stays.
    expect(screen.getByText("For developers")).toBeTruthy();
  });

  it("has language, documentation and sign out in the drawer", async () => {
    show();
    expect(screen.getByRole("button", { name: "Switch to Portuguese" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Documentation" }).getAttribute("href")).toBe("/en/docs");
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(state.replace).toHaveBeenCalledWith("/login"));
    expect(state.logout).toHaveBeenCalledTimes(1);
  });

  it.each([["en", en], ["pt", pt]] as const)("%s: the note labels are short, without the acronym", (_locale, messages) => {
    for (const label of [messages.Sidebar.nav.invoices, messages.Sidebar.nav.nfe]) expect(label).not.toContain("(");
  });
});

describe("bottom bar", () => {
  const onMenu = vi.fn();
  const show = (pathname = "/app") => wrap(<BottomBar pathname={pathname} menuOpen={false} onMenu={onMenu} />);
  const names = () => Array.from(screen.getByRole("navigation", { name: "Shortcuts" }).querySelectorAll("a, button")).map((el) => el.textContent);

  it("has five places, and asks which note when there is more than one kind", () => {
    show();
    expect(names()).toEqual(["Home", "Invoices", "New invoice", "Customers", "Menu"]);
    expect(screen.getByRole("link", { name: "Invoices" }).getAttribute("href")).toBe("/app/invoices");
    fireEvent.click(screen.getByRole("button", { name: "New invoice" }));
    expect(within(screen.getByRole("dialog")).getAllByRole("link").map((l) => l.getAttribute("href")))
      .toEqual(["/app/invoices/new", "/app/nfe/new", "/app/nfe/new?type=nfce"]);
    fireEvent.click(screen.getByRole("button", { name: "Menu" }));
    expect(onMenu).toHaveBeenCalled();
  });

  it("goes straight to the form with a single kind", () => {
    state.permissions = ["nfse.invoices.view", "nfse.invoices.issue"];
    show();
    expect(screen.getByRole("link", { name: "New invoice" }).getAttribute("href")).toBe("/app/invoices/new");
  });

  it("points Notes to the product notes for who only sees those, without Customers or New", () => {
    state.permissions = ["nfe.documents.view"];
    show("/app/nfe");
    expect(names()).toEqual(["Home", "Invoices", "Menu"]);
    expect(screen.getByRole("link", { name: "Invoices" }).getAttribute("href")).toBe("/app/nfe");
    expect(screen.getByRole("link", { name: "Invoices" }).getAttribute("aria-current")).toBe("page");
  });

  it("keeps only Home and Menu without any note permission", () => {
    state.permissions = [];
    show();
    expect(names()).toEqual(["Home", "Menu"]);
  });

  it.each(["/app/invoices/new", "/app/nfe/new"])("is not on the issuing screen %s", (pathname) => {
    show(pathname);
    expect(screen.queryByRole("navigation", { name: "Shortcuts" })).toBeNull();
  });
});

describe("account menu", () => {
  const trigger = () => screen.getByRole("button", { name: /account menu/ });
  const open = () => { fireEvent.click(trigger()); return screen.getByRole("menu"); };
  const focused = () => document.activeElement?.textContent;

  it("shows the initial and first name, with everything behind it", () => {
    wrap(<Topbar />);
    expect(trigger().textContent).toBe("MMaria");
    expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull();
    const items = within(open()).getAllByRole("menuitem").map((el) => el.textContent);
    expect(items).toEqual(["Switch to Portuguese", "Documentation", "Send an e-mail", "Sign out"]);
    expect(screen.getByRole("separator")).toBeTruthy();
  });

  it("says Account, with the e-mail initial, when the session has no name", () => {
    state.profile = { name: "", email: "joao@example.com" };
    wrap(<Topbar />);
    expect(trigger().textContent).toBe("JAccount");
  });

  it("works by keyboard and Escape gives the focus back", () => {
    wrap(<Topbar />);
    const menu = open();
    expect(focused()).toBe("Switch to Portuguese");
    fireEvent.keyDown(menu, { key: "ArrowUp" });
    expect(focused()).toBe("Sign out");
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(focused()).toBe("Switch to Portuguese");
    fireEvent.keyDown(menu, { key: "End" });
    expect(focused()).toBe("Sign out");
    fireEvent.keyDown(menu, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(trigger());
  });

  it("signs out and goes to the login", async () => {
    wrap(<Topbar />);
    fireEvent.click(within(open()).getByRole("menuitem", { name: "Sign out" }));
    await waitFor(() => expect(state.replace).toHaveBeenCalledWith("/login"));
    expect(state.logout).toHaveBeenCalledTimes(1);
  });

  it("says when signing out failed", async () => {
    state.logout.mockRejectedValue(new Error("down"));
    wrap(<Topbar />);
    fireEvent.click(within(open()).getByRole("menuitem", { name: "Sign out" }));
    expect((await screen.findByRole("alert")).textContent).toBe(en.Session.actionFailed);
    expect(state.replace).not.toHaveBeenCalled();
  });
});

describe("environment on phones", () => {
  it("names the current one and lets switch", () => {
    wrap(<Topbar />);
    const button = screen.getByRole("button", { name: "Test. Switch fiscal environment" });
    expect(button.textContent).toBe("Test");
    fireEvent.click(button);
    const groups = screen.getAllByRole("radiogroup");
    expect(groups).toHaveLength(2); // the wide-screen one and the one just opened
    fireEvent.click(within(groups[1]).getByRole("radio", { name: "Production" }));
    expect(state.switchEnv).toHaveBeenCalledWith("live");
    expect(screen.getAllByRole("radiogroup")).toHaveLength(1);
    expect(document.activeElement).toBe(button);
  });

  it("Escape closes the choice", () => {
    state.env = "live";
    wrap(<Topbar />);
    const button = screen.getByRole("button", { name: "Production. Switch fiscal environment" });
    fireEvent.click(button);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getAllByRole("radiogroup")).toHaveLength(1);
    expect(document.activeElement).toBe(button);
  });
});
