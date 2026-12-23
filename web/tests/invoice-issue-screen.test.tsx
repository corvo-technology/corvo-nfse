// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import NewInvoicePage from "@/app/(dashboard)/app/invoices/new/page";
import { ApiError } from "@/lib/api";
import { DeploymentConfigProvider } from "@/lib/deployment-config-context";
import { CLOUD_DEFAULT_CONFIG } from "@/lib/deployment-config";
import type { Company } from "@/lib/types";
import messages from "@/messages/en.json";

const mocks = vi.hoisted(() => ({ environment: "test" as "test" | "live", list: vi.fn(), create: vi.fn(), customers: vi.fn(), favorites: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), back: vi.fn() }) }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ can: () => true, fiscalEnvironment: mocks.environment }) }));
vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  companies: { list: mocks.list },
  invoices: { create: mocks.create, list: async () => ({ items: [] }) },
  customers: { find: async () => null, registry: async () => null, list: mocks.customers },
  serviceFavorites: { list: mocks.favorites },
}));

const company = {
  id: "company-1", tenantId: "t", legalName: "Example LTDA", taxId: "11222333000181", environment: "test", status: "ready",
  address: {}, municipalityCode: "3550308", defaultServiceCode: "010101", setupGaps: [],
} as unknown as Company;
const ti = messages.InvoiceIssue;

beforeEach(() => {
  mocks.environment = "test";
  sessionStorage.clear(); localStorage.clear();
  window.history.replaceState(null, "", "/app/invoices/new");
  HTMLElement.prototype.scrollIntoView = vi.fn();
  mocks.list.mockReset().mockResolvedValue({ items: [company], hasMore: false, nextCursor: null });
  mocks.create.mockReset().mockResolvedValue({ id: "inv-1" });
  mocks.customers.mockReset().mockResolvedValue({ items: [], hasMore: false, nextCursor: null });
  mocks.favorites.mockReset().mockResolvedValue([]);
});
afterEach(cleanup);

const field = (label: RegExp) => screen.getByLabelText(label) as HTMLInputElement;
const fill = (label: RegExp, value: string) => fireEvent.change(field(label), { target: { value } });
const open = async (billingEnabled = true) => {
  const view = render(
    <DeploymentConfigProvider config={{ ...CLOUD_DEFAULT_CONFIG, billingEnabled }}>
      <NextIntlClientProvider locale="en" messages={messages}><NewInvoicePage /></NextIntlClientProvider>
    </DeploymentConfigProvider>,
  );
  await screen.findByText(/^Issuing as/);
  return view;
};
const more = () => screen.getByText(messages.Invoices.more.title).closest("details") as HTMLDetailsElement;
const issue = () => fireEvent.click(screen.getByRole("button", { name: ti.submit }));
const complete = () => {
  fill(/CPF or CNPJ/, "52998224725"); fill(/^Name \/ legal name/, "Maria"); fill(/^Customer email/, "maria@example.test"); fill(/^Amount/, "10000");
};

describe("new invoice screen: environment", () => {
  it("in test says the note has no fiscal value and spends nothing", async () => {
    await open();
    expect(screen.getByTestId("environment-notice").textContent).toBe(ti.testNotice);
    expect(screen.getByText(ti.summary.testNote)).toBeTruthy();
    expect(screen.queryByText(ti.summary.oneNote)).toBeNull();
  });

  it("in production says the note is real and spends one note of the plan", async () => {
    mocks.environment = "live";
    mocks.list.mockResolvedValue({ items: [{ ...company, environment: "live" }], hasMore: false, nextCursor: null });
    await open();
    expect(screen.getByTestId("environment-notice").textContent).toBe(ti.liveNotice);
    expect(screen.getByText(ti.summary.oneNote)).toBeTruthy();
    expect(screen.queryByText(messages.Invoices.sendEmail.hintTest)).toBeNull();
  });

  it("says nothing about a plan where there is no billing", async () => {
    await open(false);
    expect(screen.queryByText(ti.summary.plan)).toBeNull();
  });
});

describe("new invoice screen: More options", () => {
  it("starts closed, and the service code stays there when the company has a default", async () => {
    await open();
    expect(more().open).toBe(false);
    expect(more().contains(screen.getByRole("combobox", { name: /Tax code|service code/i }))).toBe(true);
  });

  it("shows the service code in the service card when the company has no default", async () => {
    mocks.list.mockResolvedValue({ items: [{ ...company, defaultServiceCode: undefined }], hasMore: false, nextCursor: null });
    await open();
    expect(more().contains(screen.getByRole("combobox", { name: /Tax code|service code/i }))).toBe(false);
    expect(more().open).toBe(false);
  });

  it("opens and focuses the field the company makes mandatory", async () => {
    mocks.list.mockResolvedValue({ items: [{ ...company, municipalityCode: undefined }], hasMore: false, nextCursor: null });
    await open();
    await waitFor(() => expect(document.activeElement).toBe(field(/^Service location IBGE/)));
    expect(more().open).toBe(true);
  });

  it("opens when a restored draft already filled something in it", async () => {
    sessionStorage.setItem("corvo:invoice-draft:company-1", JSON.stringify({ form: { purchaseOrder: "PO-9" }, sendEmail: true }));
    sessionStorage.setItem("corvo:invoice-draft:last", "company-1");
    await open();
    await waitFor(() => expect(more().open).toBe(true));
  });

  it("reopens on an API error inside it and focuses the field, keeping what was typed", async () => {
    mocks.create.mockRejectedValue(new ApiError(422, "x", "ERROR_VALIDATION", undefined, [{ field: "purchaseOrder", code: "INVALID", message: "x" }]));
    await open();
    complete(); fill(/^Purchase order/, "PO-1");
    fireEvent.click(more().querySelector("summary")!);
    more().open = false; fireEvent(more(), new Event("toggle"));
    issue();
    await waitFor(() => expect(document.activeElement).toBe(field(/^Purchase order/)));
    expect(more().open).toBe(true);
    expect(field(/^Purchase order/).value).toBe("PO-1");
    fill(/^Purchase order/, "PO-2");
    expect(field(/^Purchase order/).getAttribute("aria-invalid")).toBeNull();
  });
});

describe("new invoice screen: errors", () => {
  it("shows them next to the fields, focuses the first, and drops each one once fixed", async () => {
    await open();
    fill(/^Amount/, "10000");
    expect(screen.queryByText(ti.errors.customerTaxId)).toBeNull();
    issue();
    expect(mocks.create).not.toHaveBeenCalled();
    await waitFor(() => expect(document.activeElement).toBe(field(/CPF or CNPJ/)));
    expect(screen.getByText(ti.errors.customerEmail)).toBeTruthy();
    fill(/CPF or CNPJ/, "52998224725");
    expect(screen.queryByText(ti.errors.customerTaxId)).toBeNull();
    expect(field(/^Amount/).value).toBe("100,00");
  });

  it("keeps blocking what the browser refuses, such as a partial NBS code", async () => {
    await open();
    complete(); fill(/^NBS code/, "1220");
    issue();
    expect(mocks.create).not.toHaveBeenCalled();
    expect(screen.getByText(ti.errors.nbsCode)).toBeTruthy();
    expect(more().open).toBe(true);
  });

  it("after a lost answer repeats the same body with the same key, even if the form changed", async () => {
    mocks.create.mockRejectedValueOnce(new ApiError(0, "offline"));
    await open();
    complete();
    issue();
    await screen.findByText(ti.lost);
    expect((screen.getByRole("button", { name: ti.submit }) as HTMLButtonElement).disabled).toBe(true);
    fill(/^Amount/, "99900");
    fireEvent.click(screen.getByRole("button", { name: ti.retry }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(2));
    expect(mocks.create.mock.calls[1]).toEqual(mocks.create.mock.calls[0]);
  });

  it("does not offer to repeat after a conflict", async () => {
    mocks.create.mockRejectedValueOnce(new ApiError(409, "conflict"));
    await open();
    complete();
    issue();
    await screen.findByText(messages.Invoices.fields.uncertain);
    expect(screen.queryByRole("button", { name: ti.retry })).toBeNull();
  });
});

describe("new invoice screen: customer and recent services", () => {
  it("turns a picked customer into a block, and Change empties it", async () => {
    mocks.customers.mockResolvedValue({ items: [{ id: "c1", taxId: "52998224725", name: "Maria da Silva", email: "maria@example.test" }], hasMore: false, nextCursor: null });
    await open();
    fireEvent.focus(screen.getByRole("combobox", { name: ti.search }));
    fireEvent.mouseDown(await screen.findByRole("option", { name: /Maria da Silva/ }));
    const block = screen.getByTestId("chosen-customer");
    expect(block.textContent).toContain("Maria da Silva");
    expect(block.textContent).toContain("529.982.247-25");
    expect(screen.queryByLabelText(/CPF or CNPJ/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: ti.change }));
    expect(field(/CPF or CNPJ/).value).toBe("");
    expect(field(/^Customer email/).value).toBe("");
  });

  it("shows four favorites first and the rest on demand, and none when there is none", async () => {
    mocks.favorites.mockResolvedValue([1, 2, 3, 4, 5].map((n) => ({ id: `f${n}`, companyId: "company-1", label: `Service ${n}`, description: "d", serviceCode: "010101", amountCents: null, municipalityCode: null })));
    await open();
    await screen.findByRole("button", { name: "Service 4" });
    expect(screen.queryByRole("button", { name: "Service 5" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show all (5)" }));
    expect(screen.getByRole("button", { name: "Service 5" })).toBeTruthy();
    cleanup(); mocks.favorites.mockResolvedValue([]);
    await open();
    expect(screen.queryByText(ti.recent)).toBeNull();
  });
});

describe("texts", () => {
  it("has the same keys in both languages", async () => {
    const pt = (await import("@/messages/pt.json")).default;
    const keys = (value: object, prefix = ""): string[] => Object.entries(value).flatMap(([key, child]) => (typeof child === "object" ? keys(child, `${prefix}${key}.`) : [prefix + key]));
    expect(keys(pt.InvoiceIssue).sort()).toEqual(keys(messages.InvoiceIssue).sort());
    expect(keys(pt.InvoiceView).sort()).toEqual(keys(messages.InvoiceView).sort());
  });
});
