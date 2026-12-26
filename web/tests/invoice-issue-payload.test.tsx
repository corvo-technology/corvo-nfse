// @vitest-environment jsdom
// The bodies the new-invoice screen sends to the API. They were recorded from the screen before its
// redesign: only the way a field is found may change here, never an expected body.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import NewInvoicePage from "@/app/(dashboard)/app/invoices/new/page";
import type { Company } from "@/lib/types";
import messages from "@/messages/en.json";

const mocks = vi.hoisted(() => ({ create: vi.fn(), schedule: vi.fn(), get: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), back: vi.fn() }) }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ can: () => true, fiscalEnvironment: "test" }) }));
vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  companies: { list: async () => ({ items: [company], hasMore: false, nextCursor: null }) },
  invoices: { create: mocks.create, get: mocks.get, list: async () => ({ items: [], hasMore: false, nextCursor: null }) },
  schedules: { create: mocks.schedule },
  customers: { find: async () => null, registry: async () => null, list: async () => ({ items: [], hasMore: false, nextCursor: null }) },
  serviceFavorites: { list: async () => [] },
}));

const company = {
  id: "company-1", tenantId: "t", legalName: "Example LTDA", taxId: "11222333000181", environment: "test", status: "ready",
  address: {}, municipalityCode: "3550308", defaultServiceCode: "010101", setupGaps: [],
} as unknown as Company;

const LABEL = {
  taxId: /CPF or CNPJ/, name: /^Name \/ legal name/, email: /^Customer email/, description: /^Description on the invoice/,
  amount: /^Amount/, competence: /^Service date/, submit: "Issue invoice",
};

const field = (label: RegExp) => screen.getByLabelText(label) as HTMLInputElement;
const fill = (label: RegExp, value: string) => fireEvent.change(field(label), { target: { value } });
const open = async () => {
  render(<NextIntlClientProvider locale="en" messages={messages}><NewInvoicePage /></NextIntlClientProvider>);
  await waitFor(() => expect(field(LABEL.amount).value).toBeDefined());
  await waitFor(() => expect(screen.getByText(/Company default: 010101/)).toBeTruthy());
};
const submit = async (name = LABEL.submit) => {
  fireEvent.click(screen.getByRole("button", { name }));
  await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
  const [body, key] = mocks.create.mock.calls[0];
  return { body: JSON.parse(JSON.stringify(body)), key };
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-03-10T15:00:00Z"));
  vi.spyOn(crypto, "randomUUID").mockReturnValue("00000000-0000-4000-8000-000000000001");
  sessionStorage.clear(); localStorage.clear();
  window.history.replaceState(null, "", "/app/invoices/new");
  HTMLElement.prototype.scrollIntoView = vi.fn();
  Object.values(mocks).forEach((mock) => mock.mockReset());
  mocks.create.mockResolvedValue({ id: "inv-1" });
  mocks.schedule.mockResolvedValue({});
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

const KEY = "00000000-0000-4000-8000-000000000001";

describe("new invoice: the body sent to the API", () => {
  it("simple issue", async () => {
    await open();
    fill(LABEL.taxId, "52998224725"); fill(LABEL.name, "  Maria  "); fill(LABEL.email, "maria@example.test");
    fill(LABEL.description, " Consulting "); fill(LABEL.amount, "150000");
    const sent = await submit();
    expect(sent.key).toBe(KEY);
    expect(sent.body).toEqual({
      companyTaxId: "11222333000181", externalId: `dashboard-${KEY}`,
      customer: { taxId: "52998224725", name: "Maria", email: "maria@example.test" },
      service: { description: "Consulting" }, amount: 1500, competenceDate: "2026-03-10", email: true,
    });
    expect(mocks.schedule).not.toHaveBeenCalled();
  });

  it("with every option", async () => {
    await open();
    fill(LABEL.taxId, "11222333000181"); fill(LABEL.name, "Acme"); fill(LABEL.email, "acme@example.test");
    fill(LABEL.description, "Consulting"); fill(LABEL.amount, "150000"); fill(LABEL.competence, "2026-03-01");
    fireEvent.focus(screen.getByRole("combobox", { name: /Tax code|service code/i }));
    fireEvent.change(screen.getByRole("combobox", { name: /Tax code|service code/i }), { target: { value: "010201" } });
    fireEvent.mouseDown(screen.getByRole("option", { name: /010201/ }));
    fill(/^NBS code/, "122051900"); fill(/^Service location IBGE/, "3304557"); fill(/^Deduction from the ISS base/, "10000");
    fill(/^Purchase order/, " PO-1 "); fill(/^Notes on the invoice/, " Part 2 "); fill(/^Your reference/, "order-9");
    fill(/^City/, "Rio de Janeiro"); fill(/^State/, "rj");
    fireEvent.click(screen.getByRole("checkbox", { name: new RegExp(messages.InvoiceIssue.sendEmail) }));
    const sent = await submit();
    expect(sent.body).toEqual({
      companyTaxId: "11222333000181", externalId: "order-9",
      customer: { taxId: "11222333000181", name: "Acme", email: "acme@example.test", address: { city: "Rio de Janeiro", state: "RJ" } },
      service: { description: "Consulting", code: "010201", municipalityCode: "3304557", fiscal: { nbsCode: "122051900" } },
      amount: 1500, deduction: 100, purchaseOrder: "PO-1", notes: "Part 2", competenceDate: "2026-03-01", email: false,
    });
  });

  it("customer abroad", async () => {
    await open();
    fireEvent.click(screen.getByRole("radio", { name: "Abroad" }));
    fill(LABEL.name, "Globex Inc"); fill(LABEL.email, "billing@globex.test"); fill(LABEL.amount, "100000");
    fill(/^Tax id/, " US-1 "); fill(/^Country\*/, "US"); fill(/^Street/, "Main St"); fill(/^Number\*/, "10"); fill(/^Complement/, "Suite 2");
    fill(/^District/, "Downtown"); fill(/^City\*/, "Austin"); fill(/^State, province/, "TX"); fill(/^Postal code/, "78701");
    fill(/^Service mode/, "1"); fill(/^Relationship/, "0"); fill(/^Currency\*/, "other"); fill(/^Currency code/, "790"); fill(/^Service amount in the foreign currency/, "200,50");
    fill(/^Provider support/, "01"); fill(/^Customer support/, "01"); fill(/^Temporary goods/, "3"); fill(/^Export registration/, "RE-1");
    fill(/^Invoice number/, "77"); fill(/^Exchange contract/, "88"); fill(/^Send to MDIC/, "1"); fill(/^Service resu/, "us");
    const sent = await submit();
    expect(sent.body).toEqual({
      companyTaxId: "11222333000181", externalId: `dashboard-${KEY}`,
      customer: { name: "Globex Inc", email: "billing@globex.test", foreign: { taxId: "US-1", country: "US", postalCode: "78701", city: "Austin", region: "TX", street: "Main St", number: "10", district: "Downtown", complement: "Suite 2" } },
      service: { foreignTrade: { serviceMode: "1", relationship: "0", currency: "790", amountInCurrency: 200.5, supportMechanismProvider: "01", supportMechanismTaker: "01", temporaryGoodsMovement: "3", exportRegistrationNumber: "RE-1", invoiceNumber: "77", exchangeContractNumber: "88", sendToMdic: "1", resultCountry: "US" } },
      amount: 1000, competenceDate: "2026-03-10", email: true,
    });
  });

  it("scheduled: issues now and creates the recurrence for the next period", async () => {
    await open();
    fill(LABEL.taxId, "52998224725"); fill(LABEL.name, "Maria"); fill(LABEL.email, "maria@example.test");
    fill(LABEL.description, "Monthly fee"); fill(LABEL.amount, "20000"); fill(/^Purchase order/, "PO-2");
    fireEvent.click(screen.getByRole("checkbox", { name: new RegExp(messages.Invoices.repeat.label) }));
    fill(/^Repeat until/, "2026-12-31");
    await submit("Issue and repeat");
    await waitFor(() => expect(mocks.schedule).toHaveBeenCalledTimes(1));
    const [body, key] = mocks.schedule.mock.calls[0];
    expect(key).toBe(`${KEY}:recurrence`);
    expect(JSON.parse(JSON.stringify(body))).toEqual({
      companyId: "company-1", amount: 200, competenceDate: "2026-04-10",
      customer: { taxId: "52998224725", name: "Maria", email: "maria@example.test" },
      service: { description: "Monthly fee" }, purchaseOrder: "PO-2",
      options: { type: "RECURRING", recurrence: { frequency: "MONTHLY", endsOn: "2026-12-31" }, email: { send: true } },
    });
  });

  it("repeated from an earlier note", async () => {
    mocks.get.mockResolvedValue({
      id: "old-1", companyId: "company-1", amount: 321.45, deduction: 20, customerName: "Maria",
      customerSnapshot: { taxId: "52998224725", name: "Maria", email: "maria@example.test", address: { zip: "01001000", street: "Rua A", number: "1", city: "São Paulo", state: "SP", cityCode: "3550308" } },
      serviceSnapshot: { description: "Lesson", code: "080201", municipalityCode: "3304557", purchaseOrder: "PO-3", notes: "Note", fiscal: { nbsCode: "122051900" } },
    });
    window.history.replaceState(null, "", "/app/invoices/new?from=old-1");
    await open();
    await waitFor(() => expect(field(LABEL.amount).value).toBe("321,45"));
    const sent = await submit();
    expect(sent.body).toEqual({
      companyTaxId: "11222333000181", externalId: `dashboard-${KEY}`,
      customer: { taxId: "52998224725", name: "Maria", email: "maria@example.test", address: { zip: "01001000", street: "Rua A", number: "1", cityCode: "3550308", city: "São Paulo", state: "SP" } },
      service: { description: "Lesson", code: "080201", municipalityCode: "3304557", fiscal: { nbsCode: "122051900" } },
      amount: 321.45, deduction: 20, purchaseOrder: "PO-3", notes: "Note", competenceDate: "2026-03-10", email: true,
    });
  });
});
