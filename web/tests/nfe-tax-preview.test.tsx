// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NfeForm } from "@/components/nfe/nfe-form";
import { TAX_PREVIEW_DELAY_MS } from "@/components/nfe/tax-preview";
import { emptyForm } from "@/lib/nfe-form";
import { ApiError } from "@/lib/api";
import type { Company } from "@/lib/types";
import messages from "@/messages/en.json";

const mocks = vi.hoisted(() => ({ calculate: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ fiscalEnvironment: "test", features: { nfeProduction: true } }) }));
vi.mock("@/lib/nfe", async (original) => ({ ...(await original<typeof import("@/lib/nfe")>()), calculateNfeTaxes: mocks.calculate, getNfeSettings: vi.fn().mockResolvedValue({ defaultCsosn: "101", defaultNatOp: "Venda" }) }));

const companies = [{ id: "c1", legalName: "Acme Ltda", tradeName: "Acme" }] as Company[];
const filled = () => {
  const form = emptyForm("c1");
  form.items = [{ code: "SKU1", description: "Camiseta", ncm: "61091000", cfop: "5102", unit: "UN", quantity: "2", unitPrice: "10", csosn: "101" }];
  form.payments = [{ tPag: "17", amount: "20,00" }];
  return form;
};
const answer = {
  items: [{ nItem: 1, vProd: "20.00", vTotTrib: "6.70", icmsSn: { csosn: "101", pCredSN: "2.5000", vCredICMSSN: "0.50" }, approximateTaxes: { federal: "3.10", state: 3.6, municipal: "0.00", total: "6.70", percent: "33.5", source: "IBPT", version: "26.2.A" }, ibsCbs: null, warnings: [{ code: "SOME_NEW_CODE", message: "NCM sem alíquota própria" }] }],
  totals: { vProd: "20.00", vTotTrib: "6.70", vTotTribPercent: "33.50", vCredICMSSN: "0.50", ibsCbs: null },
  warnings: [{ code: "IBPT_TABLE_EXPIRED", message: "expired (api text)" }, { code: "IBS_CBS_NOT_SUPPORTED", message: "ibs (api text)" }, "Prévia: a nota calcula ao emitir"],
};
const renderForm = (initial = filled()) => render(<NextIntlClientProvider locale="en" messages={messages}><NfeForm companies={companies} initial={initial} /></NextIntlClientProvider>);
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => { vi.useFakeTimers(); mocks.calculate.mockReset(); mocks.calculate.mockResolvedValue(answer); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("NF-e tax preview", () => {
  it("shows the approximate taxes, the Simples credit and the warnings once the items are valid", async () => {
    renderForm();
    expect(screen.getByText("Calculating the taxes…")).toBeTruthy();
    await wait(TAX_PREVIEW_DELAY_MS);
    const card = { textContent: (screen.getByTestId("tax-preview").textContent ?? "").replace(/\u00a0/g, " ") };
    expect(card.textContent).toContain("Taxes (preview)");
    expect(card.textContent).toContain("R$6.70");
    expect(card.textContent).toContain("Federal R$3.10");
    expect(card.textContent).toContain("State R$3.60");
    expect(card.textContent).toContain("33.5%");
    expect(card.textContent).toContain("Source: IBPT, version 26.2.A");
    expect(card.textContent).toContain("Simples ICMS credit (CSOSN 101)");
    expect(card.textContent).toContain("R$0.50");
    expect(card.textContent).toContain("NCM sem alíquota própria");
    expect(card.textContent).toContain("Prévia: a nota calcula ao emitir");
    // Warnings are objects: a known code gets the friendly text, an unknown one keeps the API's message.
    expect(card.textContent).toContain("The IBPT table has expired; the rates of the last version were used.");
    expect(card.textContent).toContain("The IBS/CBS group is required on this date");
    expect(card.textContent).not.toContain("expired (api text)");
    expect(card.textContent).toContain("(33.5% of the value)");
    expect(mocks.calculate).toHaveBeenCalledTimes(1);
    expect(mocks.calculate.mock.calls[0][0]).toMatchObject({ type: "nfe", companyId: "c1", items: [{ ncm: "61091000", cfop: "5102", quantity: 2, unitPrice: 10, tax: { csosn: "101" } }] });
    expect(mocks.calculate.mock.calls[0][0]).not.toHaveProperty("recipient");
  });

  it("waits for the person to stop typing before asking, and asks once", async () => {
    renderForm();
    await wait(TAX_PREVIEW_DELAY_MS - 100);
    fireEvent.change(screen.getAllByLabelText(/Quantity/)[0], { target: { value: "3" } });
    await wait(TAX_PREVIEW_DELAY_MS - 100);
    expect(mocks.calculate).not.toHaveBeenCalled();
    fireEvent.change(screen.getAllByLabelText(/Quantity/)[0], { target: { value: "4" } });
    await wait(TAX_PREVIEW_DELAY_MS);
    expect(mocks.calculate).toHaveBeenCalledTimes(1);
    expect(mocks.calculate.mock.calls[0][0].items[0].quantity).toBe(4);
  });

  it("does not ask while an item is incomplete, and says what is needed", async () => {
    const form = filled();
    form.items[0].ncm = "6109";
    renderForm(form);
    await wait(TAX_PREVIEW_DELAY_MS * 2);
    expect(mocks.calculate).not.toHaveBeenCalled();
    expect(screen.getByText(/Fill in the company and the items/)).toBeTruthy();
  });

  it("when the calculation fails, says the note calculates when issued and keeps issuing available", async () => {
    mocks.calculate.mockRejectedValue(new Error("down"));
    renderForm();
    await wait(TAX_PREVIEW_DELAY_MS);
    expect(screen.getByText("Could not calculate right now; the note calculates when issued.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Issue NF-e" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("without the IBPT table says it is not loaded yet, once", async () => {
    mocks.calculate.mockResolvedValue({ ...answer, items: [{ ...answer.items[0], approximateTaxes: null, warnings: [{ code: "IBPT_TABLE_UNAVAILABLE", message: "x" }] }], totals: { ...answer.totals, vTotTrib: null, vTotTribPercent: null }, warnings: [] });
    renderForm();
    await wait(TAX_PREVIEW_DELAY_MS);
    const text = screen.getByTestId("tax-preview").textContent ?? "";
    expect(text).toContain("The IBPT table is not loaded yet");
    expect(text).not.toContain("There is no IBPT table for the company's state");
  });

  it("shows the friendly text of the item warning for an NCM that is not in the table", async () => {
    mocks.calculate.mockResolvedValue({ ...answer, items: [{ ...answer.items[0], approximateTaxes: null, warnings: [{ code: "IBPT_NCM_NOT_FOUND", message: "x" }] }], warnings: [] });
    renderForm();
    await wait(TAX_PREVIEW_DELAY_MS);
    expect(screen.getByTestId("tax-preview").textContent).toContain("This NCM is not in the IBPT table");
  });

  it.each([
    ["PRODUCT_REGIME_UNSUPPORTED", "The product tax calculation is only for Simples Nacional or MEI companies."],
    ["COMPANY_NFE_INCOMPLETE", "Complete the company registration"],
    ["ICMS_500_INCOMPLETE", "For CSOSN 500, send vBCSTRet, pST and vICMSSTRet together."],
  ])("maps the error %s to a friendly text", async (code, expected) => {
    mocks.calculate.mockRejectedValue(new ApiError(422, "x", code));
    renderForm();
    await wait(TAX_PREVIEW_DELAY_MS);
    expect(screen.getByTestId("tax-preview").textContent).toContain(expected);
  });

  it("maps the required pCredSN from the details of a 422", async () => {
    mocks.calculate.mockRejectedValue(new ApiError(422, "x", "ERROR_NFE_VALIDATION_FAILED", undefined, [{ field: "items[0].tax.pCredSN", code: "ERROR_PCRED_SN_REQUIRED", message: "x" }]));
    renderForm();
    await wait(TAX_PREVIEW_DELAY_MS);
    expect(screen.getByTestId("tax-preview").textContent).toContain("CSOSN 101 needs the credit rate (pCredSN)");
  });
});
