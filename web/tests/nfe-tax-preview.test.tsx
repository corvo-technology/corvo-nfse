// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NfeForm } from "@/components/nfe/nfe-form";
import { emptyForm } from "@/lib/nfe-form";
import { ApiError } from "@/lib/api";
import type { Company } from "@/lib/types";
import messages from "@/messages/en.json";

const mocks = vi.hoisted(() => ({ calculate: vi.fn(), validate: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ fiscalEnvironment: "test", features: { nfeProduction: true } }) }));
vi.mock("@/lib/nfe", async (original) => ({ ...(await original<typeof import("@/lib/nfe")>()), calculateNfeTaxes: mocks.calculate, validateNfe: mocks.validate, getNfeSettings: vi.fn().mockResolvedValue({ defaultCsosn: "101", defaultNatOp: "Venda" }) }));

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
const calc = async () => { fireEvent.click(screen.getByRole("button", { name: "Calculate taxes" })); await act(async () => { await Promise.resolve(); }); };

beforeEach(() => { mocks.validate.mockReset(); mocks.calculate.mockReset(); mocks.calculate.mockResolvedValue(answer); });
afterEach(() => { cleanup(); });

describe("NF-e tax preview", () => {
  it("does not ask until the person clicks Calculate taxes, then shows the estimate in the summary", async () => {
    renderForm();
    expect(mocks.calculate).not.toHaveBeenCalled();
    expect(screen.queryByTestId("tax-preview")).toBeNull();
    await calc();
    const text = (screen.getByTestId("tax-preview").textContent ?? "").replace(/ /g, " ");
    expect(text).toContain("R$6.70");
    expect(text).toContain("Federal R$3.10");
    expect(text).toContain("State R$3.60");
    expect(text).toContain("33.5%");
    expect(text).toContain("Source: IBPT, version 26.2.A");
    expect(text).toContain("Simples ICMS credit (CSOSN 101)");
    expect(text).toContain("R$0.50");
    expect(text).toContain("NCM sem alíquota própria");
    expect(text).toContain("Prévia: a nota calcula ao emitir");
    // Warnings are objects: a known code gets the friendly text, an unknown one keeps the API's message.
    expect(text).toContain("The IBPT table has expired; the rates of the last version were used.");
    expect(text).toContain("The IBS/CBS group is required on this date");
    expect(text).not.toContain("expired (api text)");
    expect(text).toContain("Estimate before issuing");
    expect(mocks.calculate).toHaveBeenCalledTimes(1);
    expect(mocks.calculate.mock.calls[0][0]).toMatchObject({ type: "nfe", companyId: "c1", items: [{ ncm: "61091000", cfop: "5102", quantity: 2, unitPrice: 10, tax: { csosn: "101" } }] });
    // Only whether it pays ICMS goes (so the API can warn about CSOSN 101), never the whole recipient.
    expect(mocks.calculate.mock.calls[0][0].recipient).toEqual({ indIeDest: 9 });
  });

  it("sends only indIeDest and state of a complete recipient", async () => {
    const form = filled();
    form.recipient = { ...form.recipient, taxId: "123.456.789-09", name: "Maria", indIeDest: "9", street: "Rua A", number: "1", district: "Centro", zip: "01001-000", city: "São Paulo", state: "sp", cityCode: "3550308" };
    renderForm(form);
    await calc();
    expect(mocks.calculate.mock.calls[0][0].recipient).toEqual({ indIeDest: 9, state: "SP" });
  });

  it("shows the friendly text of the CSOSN 101 non-contributor warning", async () => {
    mocks.calculate.mockResolvedValue({ ...answer, warnings: [{ code: "CSOSN_101_NON_CONTRIBUTOR", message: "x" }] });
    renderForm();
    await calc();
    expect(screen.getByTestId("tax-preview").textContent).toContain("only applies to a buyer that pays ICMS");
  });

  it("says the data changed when the form changes after calculating", async () => {
    renderForm();
    await calc();
    expect(screen.queryByText("The data changed. Calculate again.")).toBeNull();
    fireEvent.change(screen.getAllByLabelText(/Quantity/)[0], { target: { value: "3" } });
    expect(screen.getByText("The data changed. Calculate again.")).toBeTruthy();
    expect(screen.getByTestId("tax-preview").textContent).not.toContain("Simples ICMS credit");
    await calc();
    expect(mocks.calculate).toHaveBeenCalledTimes(2);
    expect(mocks.calculate.mock.calls[1][0].items[0].quantity).toBe(3);
    expect(screen.queryByText("The data changed. Calculate again.")).toBeNull();
  });

  it("disables Calculate taxes while an item is incomplete, and the summary lists what is missing", () => {
    const form = filled();
    form.items[0].ncm = "6109";
    renderForm(form);
    expect((screen.getByRole("button", { name: "Calculate taxes" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/Still needed: .*items \(description, NCM, CFOP, quantity and price\)/)).toBeTruthy();
    expect(mocks.calculate).not.toHaveBeenCalled();
  });

  it("shows the Note summary column with the total and the buttons", () => {
    renderForm();
    const summary = screen.getByRole("complementary", { name: "Note summary" });
    expect(summary.textContent).toContain("Test");
    expect(summary.textContent).toContain("Total value");
    expect(summary.textContent).toContain("R$20.00");
    for (const name of ["Issue NF-e", "Validate", "Calculate taxes", "Cancel"]) expect(screen.getByRole("button", { name })).toBeTruthy();
  });

  it("when the calculation fails, says the note calculates when issued and keeps issuing available", async () => {
    mocks.calculate.mockRejectedValue(new Error("down"));
    renderForm();
    await calc();
    expect(screen.getByText("Could not calculate right now; the note calculates when issued.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Issue NF-e" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("when the calculator is unavailable (503), says so and keeps issuing available", async () => {
    mocks.calculate.mockRejectedValue(new ApiError(503, "down"));
    renderForm();
    await calc();
    expect(screen.getByText(/The tax calculator is unavailable/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Issue NF-e" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("without the IBPT table says it is not loaded yet, once", async () => {
    mocks.calculate.mockResolvedValue({ ...answer, items: [{ ...answer.items[0], approximateTaxes: null, warnings: [{ code: "IBPT_TABLE_UNAVAILABLE", message: "x" }] }], totals: { ...answer.totals, vTotTrib: null, vTotTribPercent: null }, warnings: [] });
    renderForm();
    await calc();
    const text = screen.getByTestId("tax-preview").textContent ?? "";
    expect(text).toContain("The IBPT table is not loaded yet");
    expect(text).not.toContain("There is no IBPT table for the company's state");
  });

  it("shows the friendly text of the item warning for an NCM that is not in the table", async () => {
    mocks.calculate.mockResolvedValue({ ...answer, items: [{ ...answer.items[0], approximateTaxes: null, warnings: [{ code: "IBPT_NCM_NOT_FOUND", message: "x" }] }], warnings: [] });
    renderForm();
    await calc();
    expect(screen.getByTestId("tax-preview").textContent).toContain("This NCM is not in the IBPT table");
  });

  it.each([
    ["PRODUCT_REGIME_UNSUPPORTED", "The product tax calculation is only for Simples Nacional or MEI companies."],
    ["COMPANY_NFE_INCOMPLETE", "Complete the company registration"],
    ["ICMS_500_INCOMPLETE", "For CSOSN 500, send vBCSTRet, pST and vICMSSTRet together."],
  ])("maps the error %s to a friendly text", async (code, expected) => {
    mocks.calculate.mockRejectedValue(new ApiError(422, "x", code));
    renderForm();
    await calc();
    expect(screen.getByTestId("tax-preview").textContent).toContain(expected);
  });

  it("maps the required pCredSN from the details of a 422", async () => {
    mocks.calculate.mockRejectedValue(new ApiError(422, "x", "ERROR_NFE_VALIDATION_FAILED", undefined, [{ field: "items[0].tax.pCredSN", code: "ERROR_PCRED_SN_REQUIRED", message: "x" }]));
    renderForm();
    await calc();
    expect(screen.getByTestId("tax-preview").textContent).toContain("CSOSN 101 needs the credit rate (pCredSN)");
    // A link to the company NF-e settings, and the emission stays on.
    expect(screen.getByRole("link", { name: "Open the company NF-e settings" }).getAttribute("href")).toBe("/app/companies/c1");
    expect((screen.getByRole("button", { name: "Issue NF-e" }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("MEI limit warnings", () => {
  const mei = { code: "MEI_LIMIT_EXCEEDED", message: "This note takes the year to R$ 82,000.00." };
  it("shows the MEI notice once in the summary, apart from the other warnings", async () => {
    mocks.calculate.mockResolvedValue({ ...answer, warnings: [mei, ...answer.warnings] });
    renderForm();
    await calc();
    expect(screen.getAllByTestId("mei-limit-notice")).toHaveLength(1);
    const text = screen.getByTestId("tax-preview").textContent ?? "";
    expect(text.split(mei.message)).toHaveLength(2);
    expect(text).toContain("Prévia: a nota calcula ao emitir");
    expect(screen.getByRole("button", { name: /Issue/ }).hasAttribute("disabled")).toBe(false);
  });

  it("uses the danger tone past the tolerance", async () => {
    mocks.calculate.mockResolvedValue({ ...answer, warnings: [{ code: "MEI_LIMIT_TOLERANCE_EXCEEDED", message: "Over the tolerance." }] });
    renderForm();
    await calc();
    expect(screen.getByTestId("mei-limit-notice").className).toContain("banner-danger");
  });

  it("shows the warnings of the validation without blocking the emission", async () => {
    mocks.validate.mockResolvedValue({ valid: true, accessKeyPreview: "3526...", warnings: [mei] });
    renderForm();
    fireEvent.click(screen.getByRole("button", { name: "Validate" }));
    await screen.findByTestId("mei-limit-notice");
    expect(screen.getByTestId("mei-limit-notice").textContent).toContain(mei.message);
    expect(screen.getByRole("button", { name: /Issue/ }).hasAttribute("disabled")).toBe(false);
  });
});
