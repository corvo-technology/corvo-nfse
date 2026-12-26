// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import NewInvoicePage from "@/app/(dashboard)/app/invoices/new/page";
import { ForeignTradeFields } from "@/components/dashboard/foreign-trade-fields";
import { buildForeignTrade, emptyForeignTrade, foreignTradeErrors } from "@/lib/foreign-trade";
import messages from "@/messages/en.json";

const mocks = vi.hoisted(() => ({ create: vi.fn(), calculate: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), useSearchParams: () => new URLSearchParams() }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ fiscalEnvironment: "test" }) }));
vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  companies: { list: async () => ({ items: [{ id: "c1", taxId: "11222333000181", legalName: "Acme Ltda", environment: "test", status: "ready", municipalityCode: "3550308", defaultServiceCode: "010101" }], hasMore: false, nextCursor: null }) },
  invoices: { create: mocks.create, calculate: mocks.calculate },
}));

const wrap = (node: React.ReactNode) => <NextIntlClientProvider locale="en" messages={messages}>{node}</NextIntlClientProvider>;

beforeEach(() => { sessionStorage.clear(); mocks.create.mockReset(); mocks.create.mockResolvedValue({ id: "i1" }); });
afterEach(cleanup);

const select = (label: RegExp) => screen.getByLabelText(label) as HTMLSelectElement;

describe("Foreign trade section (component)", () => {
  it("every select starts empty and offers the official options", () => {
    render(wrap(<ForeignTradeFields value={emptyForeignTrade()} onChange={() => {}} />));
    for (const label of [/^Service mode/, /^Relationship/, /^Currency\*/, /^Provider support/, /^Customer support/, /^Temporary goods/, /^Send to MDIC/]) expect(select(label).value).toBe("");
    const currencies = Array.from(select(/^Currency\*/).options).map((o) => o.textContent);
    expect(currencies).toEqual(expect.arrayContaining(["Select", "220 - Dólar dos EUA (USD)", "978 - Euro (EUR)", "540 - Libra esterlina (GBP)", "Other currency"]));
    expect(Array.from(select(/^Service mode/).options).map((o) => o.textContent)).toContain("1 - Transfronteiriço");
    expect(Array.from(select(/^Customer support/).options)).toHaveLength(27);
    expect(screen.queryByLabelText(/^Currency code/)).toBeNull();
  });

  it("shows the currency code only for another currency, and the DI/RE only for its movement", () => {
    const { rerender } = render(wrap(<ForeignTradeFields value={{ ...emptyForeignTrade(), currency: "other" }} onChange={() => {}} />));
    expect(screen.getByLabelText(/^Currency code/)).toBeTruthy();
    expect(screen.queryByLabelText(/^Import declaration/)).toBeNull();
    rerender(wrap(<ForeignTradeFields value={{ ...emptyForeignTrade(), temporaryGoodsMovement: "2" }} onChange={() => {}} />));
    expect(screen.getByLabelText(/^Import declaration/)).toBeTruthy();
    expect(screen.queryByLabelText(/^Export registration/)).toBeNull();
    rerender(wrap(<ForeignTradeFields value={{ ...emptyForeignTrade(), temporaryGoodsMovement: "3" }} onChange={() => {}} />));
    expect(screen.getByLabelText(/^Export registration/)).toBeTruthy();
    expect(screen.queryByLabelText(/^Import declaration/)).toBeNull();
  });
});

describe("foreign trade payload", () => {
  const filled = { ...emptyForeignTrade(), serviceMode: "1", relationship: "0", currency: "220", amountInCurrency: "1.500,50", supportMechanismProvider: "01", supportMechanismTaker: "01", temporaryGoodsMovement: "1" };

  it("sends codes as strings, the amount as a number and omits empty optionals", () => {
    expect(foreignTradeErrors(filled)).toEqual({});
    expect(buildForeignTrade(filled)).toEqual({ serviceMode: "1", relationship: "0", currency: "220", amountInCurrency: 1500.5, supportMechanismProvider: "01", supportMechanismTaker: "01", temporaryGoodsMovement: "1" });
  });

  it("requires DI for movement 2 and RE for 3, and drops the one that does not apply", () => {
    expect(foreignTradeErrors({ ...filled, temporaryGoodsMovement: "2" }).importDeclarationNumber).toBe("diRequired");
    expect(foreignTradeErrors({ ...filled, temporaryGoodsMovement: "3" }).exportRegistrationNumber).toBe("reRequired");
    expect(buildForeignTrade({ ...filled, temporaryGoodsMovement: "1", importDeclarationNumber: "123" })).not.toHaveProperty("importDeclarationNumber");
    expect(buildForeignTrade({ ...filled, temporaryGoodsMovement: "2", importDeclarationNumber: "123" }).importDeclarationNumber).toBe("123");
  });

  it("uses the typed code for another currency", () => {
    expect(foreignTradeErrors({ ...filled, currency: "other", currencyOther: "12" }).currencyOther).toBe("currencyCode");
    expect(buildForeignTrade({ ...filled, currency: "other", currencyOther: "790" }).currency).toBe("790");
  });
});

describe("New invoice page", () => {
  it("shows the section only for a customer abroad and sends service.foreignTrade", async () => {
    render(wrap(<NewInvoicePage />));
    await screen.findByText(/^Issuing as/);
    expect(screen.queryByRole("heading", { name: "Foreign trade" })).toBeNull();

    fireEvent.click(screen.getByRole("radio", { name: "Abroad" }));
    await screen.findByRole("heading", { name: "Foreign trade" });
    expect(select(/^Service mode/).value).toBe("");

    // Back to Brazil: the block goes away.
    fireEvent.click(screen.getByRole("radio", { name: "Brazil" }));
    expect(screen.queryByRole("heading", { name: "Foreign trade" })).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "Abroad" }));

    const type = (label: RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
    type(/^Name \/ legal name/, "Globex Inc");
    type(/^Tax id/, "US-123456");
    type(/^Country\*/, "US");
    type(/^Street/, "Main St");
    type(/^Number\*/, "10");
    type(/^District/, "Downtown");
    type(/^City\*/, "Austin");
    type(/^State, province/, "TX");
    type(/^Postal code/, "78701");
    type(/^Customer email/, "billing@globex.test");
    type(/^Amount/, "1000,00");
    type(/^Service mode/, "1");
    type(/^Relationship/, "0");
    type(/^Currency\*/, "220");
    type(/^Service amount in the foreign currency/, "200");
    type(/^Provider support/, "01");
    type(/^Customer support/, "01");
    type(/^Temporary goods/, "2");
    expect(screen.getByLabelText(/^Import declaration/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: messages.InvoiceIssue.submit }));
    expect(mocks.create).not.toHaveBeenCalled();
    expect(screen.getByLabelText(/^Import declaration/).getAttribute("aria-invalid")).toBe("true");
    type(/^Import declaration/, "DI-0001");

    const submit = screen.getByRole("button", { name: messages.InvoiceIssue.submit }) as HTMLButtonElement;
    await waitFor(() => expect(submit.disabled).toBe(false));
    fireEvent.click(submit);
    await waitFor(() => expect(mocks.create).toHaveBeenCalled());
    expect(mocks.create.mock.calls[0][0].service.foreignTrade).toEqual({
      serviceMode: "1", relationship: "0", currency: "220", amountInCurrency: 200, supportMechanismProvider: "01", supportMechanismTaker: "01",
      temporaryGoodsMovement: "2", importDeclarationNumber: "DI-0001",
    });
  });
});
