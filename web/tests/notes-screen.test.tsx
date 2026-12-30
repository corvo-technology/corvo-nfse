// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { useSyncExternalStore } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import InvoicesPage from "@/app/(dashboard)/app/invoices/page";
import ChooseNotePage from "@/app/(dashboard)/app/invoices/choose/page";
import NfeListRedirect from "@/app/(dashboard)/app/nfe/page";
import { canOpenPath } from "@/lib/route-permissions";
import messages from "@/messages/en.json";

/** The address of the screen: links and the router write it, `useSearchParams` reads it. */
const address = vi.hoisted(() => {
  let query = "";
  const listeners = new Set<() => void>();
  return {
    get: () => query,
    set: (href: string) => { query = href.split("?")[1] ?? ""; listeners.forEach((listener) => listener()); },
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
});
const mocks = vi.hoisted(() => ({
  permissions: new Set<string>(), environment: "test" as "test" | "live", replace: vi.fn(), redirect: vi.fn(),
  list: vi.fn(), cancel: vi.fn(), summaries: vi.fn(), nfe: vi.fn(), schedules: vi.fn(), pending: vi.fn(),
}));

vi.mock("next/link", () => ({
  default: ({ href, children, replace: _replace, scroll: _scroll, ...rest }: { href: string; children: React.ReactNode; replace?: boolean; scroll?: boolean }) =>
    <a href={href} {...rest} onClick={(event) => { event.preventDefault(); address.set(href); }}>{children}</a>,
}));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(useSyncExternalStore(address.subscribe, address.get, address.get)),
  useRouter: () => ({ replace: (href: string) => { mocks.replace(href); address.set(href); }, push: vi.fn() }),
  redirect: mocks.redirect,
}));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ can: (permission: string) => mocks.permissions.has(permission), tenantId: "t1", fiscalEnvironment: mocks.environment, features: { nfeProduction: false } }) }));
vi.mock("@/components/ui/toast", () => ({ useToast: () => ({ error: vi.fn(), success: vi.fn() }) }));
vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  invoices: { list: mocks.list, summaries: mocks.summaries, cancel: mocks.cancel },
  schedules: { list: mocks.schedules },
  companies: { list: async () => ({ items: [{ id: "c1", legalName: "Acme Ltda", tradeName: "Acme", taxId: "11222333000181" }], hasMore: false, nextCursor: null }) },
  integrations: { pending: mocks.pending },
}));
vi.mock("@/lib/nfe", async (original) => ({ ...(await original<typeof import("@/lib/nfe")>()), listNfe: mocks.nfe }));

const NFSE = ["nfse.invoices.view", "nfse.invoices.issue"];
const NFE = ["nfe.documents.view", "nfe.documents.issue"];
const page = <T,>(items: T[], hasMore = false) => ({ items, hasMore, nextCursor: hasMore ? "next" : null });
const now = () => new Date().toISOString();
const summary = (over: Record<string, unknown> = {}) => ({
  id: "a", type: "nfse", companyId: "c1", status: "authorized", number: 109, amount: "100.00", externalId: null, createdAt: now(),
  customerName: "Padaria Estrela", description: "Consultoria", itemCount: null, scheduledFor: null, portalFlag: null, errorCode: null, errorMessage: null, ...over,
});
const invoice = (over: Record<string, unknown> = {}) => ({ id: "a", customerName: "Padaria Estrela", serviceDescription: "Consultoria", amount: 100, status: "authorized", nfseNumber: 109, createdAt: now(), ...over });
const nfe = (over: Record<string, unknown> = {}) => ({
  type: "nfe", id: "n1", companyId: "c1", status: "authorized", number: 12, recipient: { name: "Maria Exemplo" }, items: [{ description: "Caneca" }, { description: "Copo" }, { description: "Prato" }],
  totals: { vNF: "20.00" }, lastError: null, createdAt: now(), ...over,
});

const wrap = (node: React.ReactNode) => <NextIntlClientProvider locale="en" messages={messages}>{node}</NextIntlClientProvider>;
const open = (query = "") => { address.set(query ? `?${query}` : ""); return render(wrap(<InvoicesPage />)); };
const tabs = () => within(screen.getByRole("navigation", { name: "Invoice type" })).getAllByRole("link");
/** The rows of the table only, without the "needs you" reads. */
const listCalls = () => mocks.summaries.mock.calls.map(([params]) => params).filter((params) => params.limit === 50 && "cursor" in params);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.permissions = new Set([...NFSE, ...NFE]);
  mocks.environment = "test";
  mocks.list.mockResolvedValue(page([invoice()]));
  mocks.nfe.mockResolvedValue(page([nfe()]));
  mocks.summaries.mockImplementation(async (params: { cursor?: string; status?: string }) => page("cursor" in params ? [summary(), summary({ id: "n1", type: "nfce", customerName: null, description: "Café", itemCount: 1, number: 3 })] : []));
  mocks.schedules.mockResolvedValue(page([]));
  mocks.pending.mockResolvedValue([]);
});
afterEach(cleanup);

describe("tabs and address", () => {
  it("shows every type in one list, with the type of each line", async () => {
    open();
    await screen.findByText("Padaria Estrela");
    expect(tabs().map((tab) => tab.textContent)).toEqual(["All", "ServiceNFS-e", "ProductNF-e", "CounterNFC-e"]);
    expect(tabs()[0].getAttribute("aria-current")).toBe("page");
    expect(listCalls().at(-1)).toEqual({ limit: 50, cursor: undefined });
    expect(screen.getByRole("columnheader", { name: "Type" })).toBeTruthy();
    expect(screen.getByRole("link", { name: /^Unidentified consumer/ }).getAttribute("href")).toBe("/app/nfe/n1");
    expect(screen.getByText("No. 109")).toBeTruthy();
    expect(screen.queryByText(messages.Notes.numbering, { exact: false })).toBeNull();
  });

  it("puts the tab in the address and reads that type", async () => {
    open();
    await screen.findByText("Padaria Estrela");
    act(() => { fireEvent.click(tabs()[2]); });
    expect(address.get()).toBe("type=nfe");
    await screen.findByText("Maria Exemplo");
    expect(mocks.nfe).toHaveBeenLastCalledWith({ limit: 50, cursor: undefined, type: "nfe" }, expect.anything());
    expect(screen.getByText("3 items")).toBeTruthy();
    expect(screen.queryByRole("columnheader", { name: "Type" })).toBeNull();
    act(() => { fireEvent.click(tabs()[1]); });
    await waitFor(() => expect(mocks.list).toHaveBeenLastCalledWith({ limit: 50, cursor: undefined }, expect.anything()));
  });

  it("opens on the tab of the address", async () => {
    open("type=nfce");
    await screen.findByText("Maria Exemplo");
    expect(mocks.nfe).toHaveBeenLastCalledWith({ limit: 50, cursor: undefined, type: "nfce" }, expect.anything());
    expect(tabs()[3].getAttribute("aria-current")).toBe("page");
  });

  it("drops from a tab change the filters the new tab does not have", async () => {
    open("type=nfse&origin=dashboard&filter=manual_review&company=c1");
    await screen.findByText("Padaria Estrela");
    expect(tabs()[2].getAttribute("href")).toBe("/app/invoices?type=nfe&filter=manual_review&company=c1");
    expect(tabs()[0].getAttribute("href")).toBe("/app/invoices?filter=manual_review&company=c1");
  });
});

describe("permissions", () => {
  it("service only: no tabs, the NFS-e list, and only service actions", async () => {
    mocks.permissions = new Set(NFSE);
    open("type=nfe");
    await screen.findByText("Padaria Estrela");
    expect(screen.queryByRole("navigation", { name: "Invoice type" })).toBeNull();
    expect(mocks.nfe).not.toHaveBeenCalled();
    expect(screen.getByRole("link", { name: "Import spreadsheet" }).getAttribute("href")).toBe("/app/invoices/import");
    expect(screen.getByRole("button", { name: "Download the month" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "New invoice" }).getAttribute("href")).toBe("/app/invoices/new");
  });

  it("goods only: All, Product and Counter, without the service actions", async () => {
    mocks.permissions = new Set(NFE);
    open();
    await screen.findByText("Padaria Estrela");
    expect(tabs().map((tab) => tab.textContent)).toEqual(["All", "ProductNF-e", "CounterNFC-e"]);
    expect(screen.queryByRole("link", { name: "Import spreadsheet" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Download the month" })).toBeNull();
    expect(screen.getByRole("link", { name: "New invoice" }).getAttribute("href")).toBe("/app/invoices/choose");
  });

  it("the list opens with either permission; the NFS-e detail still needs its own", () => {
    const goods = (permission: string) => NFE.includes(permission);
    expect(canOpenPath("/app/invoices", goods)).toBe(true);
    expect(canOpenPath("/app/invoices/abc", goods)).toBe(false);
    expect(canOpenPath("/app/invoices/choose", goods)).toBe(true);
    expect(canOpenPath("/app/invoices/choose", (permission) => permission === "nfse.invoices.view")).toBe(false);
  });

  it("without permission to issue there is no action on the lines", async () => {
    mocks.permissions = new Set(["nfse.invoices.view", "nfe.documents.view"]);
    open();
    await screen.findByText("Padaria Estrela");
    expect(screen.queryByRole("link", { name: /Repeat|Fix/ })).toBeNull();
    expect(screen.queryByRole("link", { name: "New invoice" })).toBeNull();
  });
});

describe("lines", () => {
  it("offers Fix on a rejected note, with the reason, and Repeat on the others", async () => {
    mocks.summaries.mockResolvedValue(page([
      summary({ id: "s1", customerName: "Ana", status: "rejected", errorMessage: "Municipality refused" }),
      summary({ id: "s2", customerName: "Bia" }),
      summary({ id: "n1", type: "nfe", customerName: "Caio", status: "rejected" }),
      summary({ id: "n2", type: "nfce", customerName: "Duda" }),
    ]));
    open();
    expect((await screen.findByRole("link", { name: "Fix the invoice for Ana" })).getAttribute("href")).toBe("/app/invoices/new?from=s1");
    expect(screen.getByRole("link", { name: "Repeat the invoice for Bia" }).getAttribute("href")).toBe("/app/invoices/new?from=s2");
    expect(screen.getByRole("link", { name: "Fix the invoice for Caio" }).getAttribute("href")).toBe("/app/nfe/new?resubmit=n1");
    expect(screen.getByRole("link", { name: "Repeat the invoice for Duda" }).getAttribute("href")).toBe("/app/nfe/new?from=n2");
    expect(screen.getByTitle("Municipality refused")).toBeTruthy();
  });

  it("an empty list has a short sentence and a way to issue", async () => {
    mocks.summaries.mockResolvedValue(page([]));
    open();
    await screen.findByText("No invoices here yet.");
    expect(screen.getByRole("link", { name: "Issue an invoice" }).getAttribute("href")).toBe("/app/invoices/choose");
  });

  it("loads the next page with the cursor", async () => {
    mocks.summaries.mockResolvedValue(page([summary()], true));
    open();
    await screen.findByText("Padaria Estrela");
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    await waitFor(() => expect(mocks.summaries).toHaveBeenCalledWith({ limit: 50, cursor: "next" }, undefined));
  });

  it("says when the list could not be read", async () => {
    mocks.summaries.mockRejectedValue(new Error("boom"));
    open();
    await screen.findByText(messages.Invoices.loadFailed);
  });
});

describe("filters", () => {
  it("asks the API for the state and the origin on All, offering only the origins every type has", async () => {
    open();
    await screen.findByText("Padaria Estrela");
    const origin = screen.getByLabelText("Source") as HTMLSelectElement;
    expect([...origin.options].map((option) => option.value)).toEqual(["", "integration", "schedule", "import"]);
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "rejected" } });
    await waitFor(() => expect(listCalls().at(-1)).toEqual({ limit: 50, cursor: undefined, status: "rejected" }));
    fireEvent.change(screen.getByLabelText("Source"), { target: { value: "integration" } });
    await waitFor(() => expect(listCalls().at(-1)).toEqual({ limit: 50, cursor: undefined, status: "rejected", origin: "integration" }));
    expect(address.get()).toBe("filter=rejected&origin=integration");
  });

  it("offers every origin on Service and none on Product", async () => {
    open("type=nfse");
    await screen.findByText("Padaria Estrela");
    expect((screen.getByLabelText("Source") as HTMLSelectElement).options).toHaveLength(6);
    act(() => { fireEvent.click(tabs()[2]); });
    await screen.findByText("Maria Exemplo");
    expect(screen.queryByLabelText("Source")).toBeNull();
  });

  it("keeps the company filter under More filters", async () => {
    open();
    await screen.findByText("Padaria Estrela");
    expect(screen.queryByLabelText("Company")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "More filters" }));
    await screen.findByRole("option", { name: "Acme" });
    fireEvent.change(screen.getByLabelText("Company"), { target: { value: "c1" } });
    await waitFor(() => expect(listCalls().at(-1)).toEqual({ limit: 50, cursor: undefined, companyId: "c1" }));
  });

  it("Scheduled shows the schedules, asking only for queued notes", async () => {
    open("filter=scheduled");
    await waitFor(() => expect(mocks.schedules).toHaveBeenCalled());
    expect(listCalls().at(-1)).toEqual({ limit: 50, cursor: undefined, status: "queued" });
    expect(screen.queryByText("Padaria Estrela")).toBeNull();
  });

  it("offers the batch actions of manual review for the service notes only", async () => {
    mocks.summaries.mockResolvedValue(page([summary({ id: "r1", status: "manual_review" }), summary({ id: "r2", type: "nfe", status: "manual_review", customerName: "Bar Lua" })]));
    open("filter=manual_review");
    expect(await screen.findByRole("button", { name: "Retry" })).toBeTruthy();
  });
});

describe("what needs you", () => {
  const sale = (id: string, blockReason = "customer_tax_id_missing") => ({ id, blockReason, amountCents: 100, createdAt: now(), provider: "woovi" });
  const rejected = (items: unknown[]) => mocks.summaries.mockImplementation(async (params: { cursor?: string; status?: string }) => page("cursor" in params ? [] : params.status === "rejected" ? items : []));

  it("counts rejected notes and sales, and leads to the list with the way to the other", async () => {
    mocks.permissions.add("integrations.view");
    mocks.pending.mockResolvedValue([sale("v1"), sale("v2")]);
    rejected([summary({ status: "rejected" })]);
    open();
    expect(await screen.findByText("3 need you: 1 rejected and 2 sales without a tax ID")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Resolve" }).getAttribute("href")).toBe("/app/invoices?filter=rejected");
    expect(screen.getByRole("link", { name: "See 2 sales without a tax ID" }).getAttribute("href")).toBe("/app/invoices?filter=sales");
    act(() => { fireEvent.click(screen.getByRole("link", { name: "Resolve" })); });
    await waitFor(() => expect(screen.getByRole("link", { name: "Resolve" }).getAttribute("href")).toBe("/app/invoices?filter=sales"));
  });

  it("goes straight to the only rejected note, and ignores old rejections", async () => {
    rejected([summary({ id: "x9", status: "rejected" }), summary({ id: "old", status: "rejected", createdAt: "2020-01-01T00:00:00.000Z" })]);
    open();
    expect(await screen.findByText("1 needs you: 1 rejected")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Resolve" }).getAttribute("href")).toBe("/app/invoices/x9");
  });

  it("goes straight to the only pending sale and lists the sales on their filter", async () => {
    mocks.permissions.add("integrations.view");
    mocks.pending.mockResolvedValue([sale("v1", "other")]);
    open();
    expect(await screen.findByText("1 needs you: 1 pending sale")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Resolve" }).getAttribute("href")).toBe("/app/integrations/sales/v1");
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "sales" } });
    expect(await screen.findByText(messages.Integrations.pendingSales.intro)).toBeTruthy();
  });

  it("is not there when nothing waits", async () => {
    open();
    await screen.findByText("Padaria Estrela");
    expect(screen.queryByRole("link", { name: "Resolve" })).toBeNull();
  });
});

describe("skipped numbers", () => {
  it.each(["nfe", "nfce"])("the %s tab says they are numbered apart and links to the check", async (type) => {
    open(`type=${type}`);
    await screen.findByText("Maria Exemplo");
    expect(screen.getByRole("link", { name: "Check skipped numbers" }).getAttribute("href")).toBe("/app/nfe/number-gaps");
    expect(screen.getByRole("note").textContent).toBe(messages.Nfe.homologationNotice);
  });

  it("is not on the service tab", async () => {
    open("type=nfse");
    await screen.findByText("Padaria Estrela");
    expect(screen.queryByRole("link", { name: "Check skipped numbers" })).toBeNull();
  });
});

describe("old NF-e list address", () => {
  it.each([
    [{}, "/app/invoices?type=nfe"],
    [{ type: "nfce", company: "c1" }, "/app/invoices?type=nfce&company=c1"],
    [{ filter: "rejected" }, "/app/invoices?filter=rejected&type=nfe"],
  ])("%j goes to %s", async (query, href) => {
    await NfeListRedirect({ searchParams: Promise.resolve(query) });
    expect(mocks.redirect).toHaveBeenCalledWith(href);
  });
});

describe("what did you sell", () => {
  const show = () => render(wrap(<ChooseNotePage />));

  it("offers the three answers to who may issue everything", () => {
    show();
    expect(screen.getByRole("heading", { name: "What did you sell?" })).toBeTruthy();
    expect(screen.getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual(["/app/invoices/new", "/app/nfe/new", "/app/nfe/new?type=nfce"]);
  });

  it("offers product and counter to who only issues goods", () => {
    mocks.permissions = new Set(NFE);
    show();
    expect(screen.getAllByRole("link")).toHaveLength(2);
  });

  it("sends who only issues services straight to the form", () => {
    mocks.permissions = new Set(NFSE);
    show();
    expect(screen.queryByRole("link")).toBeNull();
    expect(mocks.replace).toHaveBeenCalledWith("/app/invoices/new");
  });
});

describe("A scheduled note on the list", () => {
  const waiting = () => summary({ status: "queued", number: null, scheduledFor: "2099-01-12T12:00:00.000Z" });
  afterEach(() => { Reflect.deleteProperty(window, "matchMedia"); });
  beforeEach(() => { mocks.summaries.mockImplementation(async (params: { cursor?: string }) => page("cursor" in params ? [waiting()] : [])); });

  it.each([true, false])("says the day it goes out and offers \"Do not issue\" (wide screen: %s)", async (wide) => {
    Object.defineProperty(window, "matchMedia", { configurable: true, value: () => ({ matches: wide, addEventListener() {}, removeEventListener() {} }) });
    mocks.cancel.mockResolvedValue({ status: "cancelled" });
    open();
    expect(await screen.findByText("Goes out on January 12")).toBeTruthy();
    const before = listCalls().length;
    fireEvent.click(screen.getByRole("button", { name: "Do not issue the invoice of Padaria Estrela" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Do not issue" }));
    await waitFor(() => expect(mocks.cancel).toHaveBeenCalledWith("a", { reason: "other" }));
    await waitFor(() => expect(listCalls().length).toBeGreaterThan(before));
  });

  it("has no action for who cannot cancel", async () => {
    mocks.permissions = new Set(["nfse.invoices.view", "nfe.documents.view"]);
    open();
    expect(await screen.findByText("Goes out on January 12")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Do not issue/ })).toBeNull();
  });
});
