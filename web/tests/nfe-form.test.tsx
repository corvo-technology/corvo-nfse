// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NfeForm } from "@/components/nfe/nfe-form";
import { ApiError } from "@/lib/api";
import { emptyForm, fromDocument, toCreateInput, totalsPreview } from "@/lib/nfe-form";
import type { NfeDocument } from "@/lib/nfe";
import type { Company } from "@/lib/types";
import messages from "@/messages/en.json";

const mocks = vi.hoisted(() => ({ create: vi.fn(), validate: vi.fn(), resubmit: vi.fn(), push: vi.fn(), schedule: vi.fn(), marketplaces: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }));
const auth = vi.hoisted(() => ({ env: "test" as "test" | "live", nfeProduction: false }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ fiscalEnvironment: auth.env, features: { nfeProduction: auth.nfeProduction } }) }));
beforeEach(() => { auth.env = "test"; auth.nfeProduction = false; });
vi.mock("@/lib/api", async (original) => ({ ...(await original<typeof import("@/lib/api")>()), schedules: { createNfe: mocks.schedule }, nfeMarketplaces: { list: mocks.marketplaces } }));
vi.mock("@/lib/nfe", async (original) => ({ ...(await original<typeof import("@/lib/nfe")>()), createNfe: mocks.create, validateNfe: mocks.validate, resubmitNfe: mocks.resubmit }));

const companies = [{ id: "c1", legalName: "Acme Ltda", tradeName: "Acme" }] as Company[];
const filled = () => {
  const form = emptyForm("c1");
  form.recipient = { ...form.recipient, taxId: "123.456.789-09", name: "Maria da Silva", street: "Rua das Flores", number: "10", district: "Centro", zip: "01001-000", cityCode: "3550308", city: "São Paulo", state: "sp" };
  form.items = [
    { code: "SKU1", description: "Camiseta", ncm: "6109.10.00", cfop: "5102", unit: "UN", quantity: "2", unitPrice: "10", csosn: "" },
    { code: "SKU2", description: "Calça", ncm: "62034200", cfop: "5102", unit: "UN", quantity: "1", unitPrice: "30,5", csosn: "400" },
  ];
  form.payments = [{ tPag: "17", amount: "50,50" }];
  return form;
};
const renderForm = (initial = filled(), resubmitId?: string) => render(<NextIntlClientProvider locale="en" messages={messages}><NfeForm companies={companies} initial={initial} resubmitId={resubmitId} /></NextIntlClientProvider>);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.create.mockResolvedValue({ type: "nfe", id: "n9", status: "queued" });
  mocks.resubmit.mockResolvedValue({ type: "nfe", id: "n1", status: "queued" });
  mocks.validate.mockResolvedValue({ valid: true, accessKeyPreview: "3525" + "1".repeat(40) });
  mocks.marketplaces.mockResolvedValue([]);
});
afterEach(cleanup);

describe("NF-e form", () => {
  it("in TEST shows the homologação banner and can issue", () => {
    renderForm();
    expect(screen.getByText(messages.Nfe.form.homologation)).toBeTruthy();
    expect(screen.queryByText(messages.Nfe.form.productionLocked)).toBeNull();
    expect((screen.getByRole("button", { name: "Issue NF-e" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("in LIVE with production off says it is not open, keeps the emit button off and the validation on", () => {
    auth.env = "live";
    renderForm();
    expect(screen.getByText(messages.Nfe.form.productionLocked)).toBeTruthy();
    expect(screen.queryByText(messages.Nfe.form.homologation)).toBeNull();
    expect((screen.getByRole("button", { name: "Issue NF-e" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Validate" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("in LIVE with production on shows no homologação banner and can issue", () => {
    auth.env = "live"; auth.nfeProduction = true;
    renderForm();
    expect(screen.queryByText(messages.Nfe.form.homologation)).toBeNull();
    expect(screen.queryByText(messages.Nfe.form.productionLocked)).toBeNull();
    expect((screen.getByRole("button", { name: "Issue NF-e" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("marks the NCM field of the second item when the API reports items[1].ncm", async () => {
    mocks.validate.mockRejectedValue(new ApiError(422, "invalid", "NFE_VALIDATION_FAILED", undefined, [{ field: "items[1].ncm", code: "NCM_INVALID", message: "bad ncm" }]));
    renderForm();
    fireEvent.click(screen.getByRole("button", { name: "Validate" }));
    const message = await screen.findByText(messages.ApiErrors.ncm_invalid);
    const ncmFields = screen.getAllByLabelText(/^NCM/);
    expect(ncmFields).toHaveLength(2);
    expect(ncmFields[0].getAttribute("aria-invalid")).toBeNull();
    expect(ncmFields[1].getAttribute("aria-invalid")).toBe("true");
    expect(message.id).toBe(ncmFields[1].getAttribute("aria-describedby"));
    expect(screen.getByRole("alert").textContent).toBe(messages.Nfe.form.fixFields);
  });

  it("a validation sends nothing: no number, no issue", async () => {
    renderForm();
    fireEvent.click(screen.getByRole("button", { name: "Validate" }));
    await screen.findByText(/The data is fine/);
    expect(mocks.validate).toHaveBeenCalledTimes(1);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("a double click sends one request with one key; the same content retried keeps the key", async () => {
    let release: (value: unknown) => void = () => undefined;
    mocks.create.mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
    renderForm();
    const issue = screen.getByRole("button", { name: "Issue NF-e" });
    fireEvent.click(issue);
    fireEvent.click(issue);
    expect(mocks.create).toHaveBeenCalledTimes(1);
    release({ type: "nfe", id: "n9", status: "queued" });
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith("/app/nfe/n9"));
  });

  it("a retry after a failure with the same content reuses the key; changing the content makes a new one", async () => {
    mocks.create.mockRejectedValueOnce(new ApiError(0, "Could not connect to the server.")).mockResolvedValue({ type: "nfe", id: "n9", status: "queued" });
    renderForm();
    fireEvent.click(screen.getByRole("button", { name: "Issue NF-e" }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
    await waitFor(() => expect((screen.getByRole("button", { name: "Issue NF-e" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Issue NF-e" }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(2));
    expect(mocks.create.mock.calls[1][1]).toBe(mocks.create.mock.calls[0][1]);
    expect(typeof mocks.create.mock.calls[0][1]).toBe("string");
  });

  it("sends the typed data as the API body (numbers, digits-only NCM, UF in capitals) and goes to the new note", async () => {
    renderForm();
    fireEvent.click(screen.getByRole("button", { name: "Issue NF-e" }));
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith("/app/nfe/n9"));
    const [input] = mocks.create.mock.calls[0];
    expect(input).toMatchObject({
      companyId: "c1",
      recipient: { taxId: "123.456.789-09", indIeDest: 9, address: { state: "SP", cityCode: "3550308" } },
      items: [{ code: "SKU1", ncm: "61091000", quantity: 2, unitPrice: 10 }, { code: "SKU2", unitPrice: 30.5, tax: { csosn: "400" } }],
      payments: [{ tPag: "17", amount: 50.5 }],
      sendEmail: true,
    });
  });

  it("the IE field only appears for a taxpayer recipient", () => {
    renderForm();
    expect(screen.queryByLabelText(/^State registration/)).toBeNull();
    fireEvent.change(screen.getByLabelText(/Recipient's state registration/), { target: { value: "1" } });
    expect(screen.getByLabelText(/^State registration/)).toBeTruthy();
  });

  it("adds and removes items, and shows the preview total", () => {
    renderForm();
    expect(screen.getAllByText(/R\$\s?50,50|\$50\.50/).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Add item" }));
    expect(screen.getAllByLabelText(/^NCM/)).toHaveLength(3);
    fireEvent.click(screen.getByRole("button", { name: "Remove item 3" }));
    expect(screen.getAllByLabelText(/^NCM/)).toHaveLength(2);
  });

  it("a rejected note is resent with PUT to the same note, with the company locked", async () => {
    renderForm(filled(), "n1");
    expect((screen.getByLabelText(/^Company/) as HTMLSelectElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Send NF-e again" }));
    await waitFor(() => expect(mocks.resubmit).toHaveBeenCalledWith("n1", expect.objectContaining({ companyId: "c1" }), expect.any(String)));
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("lists on top a problem that has no field on the screen (such as the company setup)", async () => {
    mocks.create.mockRejectedValue(new ApiError(422, "x", "COMPANY_NFE_INCOMPLETE", undefined, [{ field: "state_registration", code: "COMPANY_NFE_INCOMPLETE", message: "lacks" }]));
    renderForm();
    fireEvent.click(screen.getByRole("button", { name: "Issue NF-e" }));
    const banner = await screen.findByRole("alert");
    expect(banner.textContent).toContain("state_registration");
    expect(banner.textContent).toContain(messages.ApiErrors.company_nfe_incomplete);
  });
});

describe("form helpers", () => {
  it("rounds each item to cents (half up) for the preview", () => {
    expect(totalsPreview([{ quantity: "3", unitPrice: "0.335" }, { quantity: "1", unitPrice: "1.005" }])).toBeCloseTo(1.01 + 1.01, 5);
    expect(totalsPreview([{ quantity: "", unitPrice: "" }])).toBe(0);
  });

  it("fills the form back from a rejected note", () => {
    const doc = {
      companyId: "c1", natOp: "Venda", additionalInfo: null,
      recipient: { taxId: "12345678909", name: "Maria", indIeDest: 9, stateRegistration: null, email: null, address: { street: "Rua", number: "1", complement: null, district: "Centro", zip: "01001000", cityCode: "3550308", city: "SP", state: "SP" } },
      items: [{ nItem: 1, code: "A", description: "D", ncm: "61091000", cfop: "5102", unit: "UN", quantity: "2.0000", unitPrice: "10.0000000000", total: "20.00", tax: { csosn: "102" } }],
      payment: { payments: [{ tPag: "17", amount: "20.00" }], change: "0.00" },
    } as unknown as NfeDocument;
    const form = fromDocument(doc);
    expect(form.items[0]).toMatchObject({ quantity: "2", unitPrice: "10,00", csosn: "102", cfopManual: true });
    expect(form.payments).toEqual([{ tPag: "17", amount: "20,00" }]);
    expect(toCreateInput(form).recipient.address.complement).toBeUndefined();
    expect(form).toMatchObject({ indPres: "1", marketplace: false, intermediaryCnpj: "", intermediaryId: "" });
  });

  it("fills back the way of the sale and the marketplace of a note", () => {
    const doc = {
      companyId: "c1", natOp: "Venda", additionalInfo: null, indPres: 2, intermediary: { cnpj: "11222333000181", id: "minha-loja" },
      recipient: null, items: [], payment: { payments: [], change: "0.00" },
    } as unknown as NfeDocument;
    const form = fromDocument(doc);
    expect(form).toMatchObject({ indPres: "2", marketplace: true, intermediaryCnpj: "11.222.333/0001-81", intermediaryId: "minha-loja" });
    expect(toCreateInput(form)).toMatchObject({ indPres: 2, intermediary: { cnpj: "11.222.333/0001-81", id: "minha-loja" } });
    expect(fromDocument({ ...doc, indPres: 3, intermediary: { cnpj: null, id: null } } as unknown as NfeDocument)).toMatchObject({ indPres: "3", marketplace: false });
  });
});

describe("NF-e form: how the sale was made and the marketplace", () => {
  const tiktok = { id: "m1", companyId: "c1", name: "TikTok Shop", cnpj: "11222333000181", storeId: "minha-loja", createdAt: "2026-12-01T00:00:00Z" };
  const shopee = { id: "m2", companyId: "c1", name: "Shopee", cnpj: "27125453000109", storeId: "loja-shopee", createdAt: "2026-12-01T00:00:00Z" };
  const marketplaceBox = () => screen.getByLabelText(messages.Nfe.form.marketplace) as HTMLInputElement;

  it("an in-person sale sends neither indPres nor intermediary, as before", async () => {
    renderForm();
    fireEvent.click(screen.getByRole("button", { name: "Issue NF-e" }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledOnce());
    const [input] = mocks.create.mock.calls[0];
    expect(input).not.toHaveProperty("indPres");
    expect(input).not.toHaveProperty("intermediary");
  });

  it("with only one marketplace saved, ticking the box fills its CNPJ and store id", async () => {
    mocks.marketplaces.mockResolvedValue([tiktok]);
    renderForm();
    await waitFor(() => expect(mocks.marketplaces).toHaveBeenCalledWith("c1", expect.anything()));
    fireEvent.change(screen.getByLabelText(messages.Nfe.form.indPres), { target: { value: "2" } });
    fireEvent.click(marketplaceBox());
    await waitFor(() => expect((screen.getByLabelText(/^Marketplace CNPJ/) as HTMLInputElement).value).toBe("11.222.333/0001-81"));
    expect((screen.getByLabelText(/^Your store on the marketplace/) as HTMLInputElement).value).toBe("minha-loja");
    fireEvent.click(screen.getByRole("button", { name: "Issue NF-e" }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledOnce());
    expect(mocks.create.mock.calls[0][0]).toMatchObject({ indPres: 2, intermediary: { cnpj: "11.222.333/0001-81", id: "minha-loja" } });
  });

  it("picks one of the saved marketplaces, and an in-person sale through it keeps indPres 1", async () => {
    mocks.marketplaces.mockResolvedValue([tiktok, shopee]);
    renderForm();
    await waitFor(() => expect(mocks.marketplaces).toHaveBeenCalled());
    fireEvent.click(marketplaceBox());
    fireEvent.change(await screen.findByLabelText(messages.Nfe.form.marketplacePick), { target: { value: "m2" } });
    fireEvent.click(screen.getByRole("button", { name: "Issue NF-e" }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledOnce());
    expect(mocks.create.mock.calls[0][0]).toMatchObject({ indPres: 1, intermediary: { cnpj: "27.125.453/0001-09", id: "loja-shopee" } });
  });

  it("changing the company clears a marketplace picked from the old company's list, but keeps one typed by hand", async () => {
    const other = { id: "m3", companyId: "c2", name: "TikTok Shop", cnpj: "11222333000181", storeId: "outra-loja", createdAt: "2026-12-01T00:00:00Z" };
    mocks.marketplaces.mockImplementation((companyId: string) => Promise.resolve(companyId === "c1" ? [tiktok, shopee] : [other]));
    const two = [...companies, { id: "c2", legalName: "Beta Ltda", tradeName: "Beta" }] as Company[];
    render(<NextIntlClientProvider locale="en" messages={messages}><NfeForm companies={two} initial={filled()} /></NextIntlClientProvider>);
    await waitFor(() => expect(mocks.marketplaces).toHaveBeenCalledWith("c1", expect.anything()));
    fireEvent.click(marketplaceBox());
    fireEvent.change(await screen.findByLabelText(messages.Nfe.form.marketplacePick), { target: { value: "m2" } });
    const cnpj = () => (screen.getByLabelText(/^Marketplace CNPJ/) as HTMLInputElement).value;
    const store = () => (screen.getByLabelText(/^Your store on the marketplace/) as HTMLInputElement).value;
    expect(store()).toBe("loja-shopee");
    fireEvent.change(screen.getByLabelText(new RegExp(`^${messages.Nfe.form.company}`)), { target: { value: "c2" } });
    expect(cnpj()).toBe("");
    expect(store()).toBe("");
    await waitFor(() => expect(mocks.marketplaces).toHaveBeenCalledWith("c2", expect.anything()));
    fireEvent.change(screen.getByLabelText(/^Marketplace CNPJ/), { target: { value: "27125453000109" } });
    fireEvent.change(screen.getByLabelText(/^Your store on the marketplace/), { target: { value: "loja-digitada" } });
    fireEvent.change(screen.getByLabelText(new RegExp(`^${messages.Nfe.form.company}`)), { target: { value: "c1" } });
    expect(cnpj()).toBe("27.125.453/0001-09");
    expect(store()).toBe("loja-digitada");
  });

  it("in person outside the store (5) has no marketplace, and drops one already ticked", async () => {
    renderForm();
    fireEvent.click(marketplaceBox());
    fireEvent.change(screen.getByLabelText(messages.Nfe.form.indPres), { target: { value: "5" } });
    expect(screen.queryByLabelText(messages.Nfe.form.marketplace)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Issue NF-e" }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledOnce());
    expect(mocks.create.mock.calls[0][0]).toMatchObject({ indPres: 5 });
    expect(mocks.create.mock.calls[0][0]).not.toHaveProperty("intermediary");
  });

  it("shows the API error of the intermediary on its field", async () => {
    mocks.validate.mockRejectedValue(new ApiError(422, "invalid", "NFE_VALIDATION_FAILED", undefined, [{ field: "intermediary", code: "NFE_INTERMEDIARY_INVALID", message: "bad" }]));
    renderForm();
    fireEvent.change(screen.getByLabelText(messages.Nfe.form.indPres), { target: { value: "2" } });
    fireEvent.click(marketplaceBox());
    fireEvent.click(screen.getByRole("button", { name: "Validate" }));
    await waitFor(() => expect(screen.getByLabelText(/^Marketplace CNPJ/).getAttribute("aria-invalid")).toBe("true"));
  });
});

describe("NF-e form: schedule and repeat", () => {
  beforeEach(() => mocks.schedule.mockResolvedValue({ id: "sch1", type: "nfe" }));

  it("issues now by default and does not ask for a date", () => {
    renderForm();
    expect((screen.getByLabelText("Issue now") as HTMLInputElement).checked).toBe(true);
    expect(screen.queryByLabelText(/Date of the first issue/)).toBeNull();
  });

  it("scheduling shows the stock warning, asks for the date and sends it to the schedule, not to the NF-e", async () => {
    renderForm();
    fireEvent.click(screen.getByLabelText("Schedule for a date"));
    expect(screen.getByText(messages.Schedules.stockWarning)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Schedule NF-e" }));
    await screen.findByText(messages.Nfe.form.schedule.dateRequired);
    expect(mocks.schedule).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText(/Date of the first issue/), { target: { value: "2099-01-05" } });
    fireEvent.click(screen.getByRole("button", { name: "Schedule NF-e" }));
    await waitFor(() => expect(mocks.schedule).toHaveBeenCalledTimes(1));
    const [input, when, key] = mocks.schedule.mock.calls[0] as [{ companyId: string }, { firstDate: string; frequency?: string }, string];
    expect(input.companyId).toBe("c1");
    expect(when).toEqual({ firstDate: "2099-01-05" });
    expect(key).toMatch(/\S/);
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.push).toHaveBeenCalledWith("/app/schedules/sch1");
  });

  it("repeating sends the frequency and the last day", async () => {
    renderForm();
    fireEvent.click(screen.getByLabelText("Repeat"));
    fireEvent.change(screen.getByLabelText(/Date of the first issue/), { target: { value: "2099-01-05" } });
    fireEvent.change(screen.getByLabelText(/Last day/), { target: { value: "2099-12-31" } });
    fireEvent.click(screen.getByRole("button", { name: "Create repetition" }));
    await waitFor(() => expect(mocks.schedule).toHaveBeenCalledTimes(1));
    expect(mocks.schedule.mock.calls[0][1]).toEqual({ firstDate: "2099-01-05", frequency: "MONTHLY", endsOn: "2099-12-31" });
  });

  it("a note the API refuses is not scheduled: the problems show on the form", async () => {
    mocks.schedule.mockRejectedValueOnce(new ApiError(422, "invalid", "NFE_VALIDATION_FAILED", undefined, [{ field: "items[1].ncm", code: "NCM_INVALID", message: "bad ncm" }]));
    renderForm();
    fireEvent.click(screen.getByLabelText("Schedule for a date"));
    fireEvent.change(screen.getByLabelText(/Date of the first issue/), { target: { value: "2099-01-05" } });
    fireEvent.click(screen.getByRole("button", { name: "Schedule NF-e" }));
    await screen.findByText(messages.ApiErrors.ncm_invalid);
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it("an item with CSOSN 101 asks for its own credit rate, sends it, and shows the API error on that field", async () => {
    const form = filled();
    form.items = [{ ...form.items[0], csosn: "101" }];
    form.payments = [{ tPag: "17", amount: "20,00" }];
    renderForm(form);
    const rate = screen.getByLabelText(/Simples credit \(%\)/) as HTMLInputElement;
    fireEvent.change(rate, { target: { value: "2,5" } });
    expect(toCreateInput({ ...form, items: [{ ...form.items[0], pCredSN: "2,5" }] }).items[0].tax).toEqual({ csosn: "101", pCredSN: 2.5 });
    // Nothing typed: only the CSOSN goes, the API uses the company rate.
    expect(toCreateInput(form).items[0].tax).toEqual({ csosn: "101" });
    mocks.validate.mockRejectedValue(new ApiError(422, "x", "ERROR_NFE_VALIDATION_FAILED", undefined, [{ field: "items[0].tax.pCredSN", code: "ERROR_PCRED_SN_REQUIRED", message: "x" }]));
    fireEvent.click(screen.getByRole("button", { name: "Validate" }));
    await waitFor(() => expect(mocks.validate).toHaveBeenCalled());
    expect(mocks.validate.mock.calls[0][0].items[0].tax).toEqual({ csosn: "101", pCredSN: 2.5 });
    const message = await screen.findByText(messages.ApiErrors.pcred_sn_required);
    expect(message.closest("fieldset")).toBeTruthy();
    expect(screen.queryByText(/items\[0\]\.tax\.pCredSN:/)).toBeNull();
  });

  it("an item without CSOSN 101 has no credit rate field", () => {
    renderForm();
    expect(screen.queryByLabelText(/Simples credit \(%\)/)).toBeNull();
  });

  it("fixing a rejected note has no scheduling", () => {
    renderForm(filled(), "n1");
    expect(screen.queryByLabelText("Schedule for a date")).toBeNull();
  });
});

describe("NF-e form: freight mode (modFrete)", () => {
  const select = () => screen.getByLabelText("Freight", { selector: "select" }) as HTMLSelectElement;
  const doc = (modFrete: number | undefined, vFrete: string) => ({
    companyId: "c1", natOp: "Venda", indPres: 1, modFrete, recipient: null, items: [],
    totals: { vFrete }, payment: { payments: [], change: "0.00" }, additionalInfo: null,
  }) as unknown as NfeDocument;

  it("is Automatic by default and then sends nothing", async () => {
    renderForm();
    expect(select().value).toBe("");
    expect(Array.from(select().options).map((option) => option.text)).toEqual(["Automatic", "Paid by the seller", "Paid by the buyer", "Paid by a third party", "Seller's own transport", "Buyer's own transport", "No transport"]);
    fireEvent.click(screen.getByRole("button", { name: messages.Nfe.form.issue }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalled());
    expect(mocks.create.mock.calls[0][0]).not.toHaveProperty("modFrete");
  });

  it.each([["0", 0], ["1", 1], ["2", 2], ["3", 3], ["4", 4], ["9", 9]])("sends the chosen value %s as a number", (value, sent) => {
    expect(toCreateInput({ ...filled(), modFrete: value as "0" }).modFrete).toBe(sent);
  });

  it("sends what was picked on the screen", async () => {
    renderForm();
    fireEvent.change(select(), { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: messages.Nfe.form.issue }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalled());
    expect(mocks.create.mock.calls[0][0]).toMatchObject({ modFrete: 1 });
  });

  it("a copied note keeps 0 to 4; 9 opens as Automatic", () => {
    for (const value of [0, 1, 2, 3, 4]) expect(fromDocument(doc(value, "10.00")).modFrete).toBe(String(value));
    expect(fromDocument(doc(9, "0.00")).modFrete).toBe("");
    expect(fromDocument(doc(9, "10.00")).modFrete).toBe("");
    expect(fromDocument(doc(undefined, "0.00")).modFrete).toBe("");
  });

  it("a copy of a note with 9 that gets freight added sends no modFrete", () => {
    const form = filled();
    const items = form.items.map((item) => ({ ...item, freight: "12.50" }));
    const input = toCreateInput({ ...form, items, modFrete: fromDocument(doc(9, "0.00")).modFrete });
    expect(input.items[0]).toMatchObject({ freight: 12.5 });
    expect(input).not.toHaveProperty("modFrete");
  });
});
