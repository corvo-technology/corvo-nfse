// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NfeSettingsForm } from "@/components/companies/nfe-settings-form";
import { ApiError } from "@/lib/api";
import messages from "@/messages/en.json";

const mocks = vi.hoisted(() => ({ get: vi.fn(), update: vi.fn(), readiness: vi.fn() }));
vi.mock("@/lib/nfe", async (original) => ({
  ...(await original<typeof import("@/lib/nfe")>()),
  getNfeSettings: async (id: string, signal?: AbortSignal, check?: boolean) => check ? { ...(await mocks.get(id, signal)), readiness: await mocks.readiness() } : mocks.get(id, signal),
  updateNfeSettings: mocks.update,
}));

const settings = (overrides = {}) => ({
  companyId: "c1", stateRegistration: null, crt: null, defaultSeries: 1, defaultNatOp: "Venda de mercadoria", defaultCsosn: "102", defaultOrigin: 0, defaultPisCst: "49", defaultCofinsCst: "49",
  enabledAt: null, missing: ["state_registration", "crt"], ...overrides,
});
const renderForm = (canManage = true, nfce = false) => render(<NextIntlClientProvider locale="en" messages={messages}><NfeSettingsForm companyId="c1" canManage={canManage} nfce={nfce} /></NextIntlClientProvider>);

const readiness = (overrides = {}) => ({
  companyId: "c1", ready: true, status: "ready", message: "x", stateRegistration: null, suggestedStateRegistration: null, registrations: [], missing: [], checkedAt: null, ...overrides,
});

beforeEach(() => { vi.clearAllMocks(); mocks.get.mockResolvedValue(settings()); mocks.readiness.mockResolvedValue(readiness()); });
afterEach(cleanup);

describe("NfeSettingsForm", () => {
  it("lists what is still missing to issue NF-e, in plain words", async () => {
    renderForm();
    await screen.findByText("This is still missing to issue NF-e:");
    expect(screen.getByText("State registration (IE)", { selector: "li" })).toBeTruthy();
    expect(screen.getByText("The company's tax regime (Simples Nacional or MEI)", { selector: "li" })).toBeTruthy();
  });

  it("says the company is ready when nothing is missing", async () => {
    mocks.get.mockResolvedValue(settings({ stateRegistration: "110042490114", crt: 1, missing: [] }));
    renderForm();
    await screen.findByText("All set: the company can issue NF-e.");
    expect((screen.getByLabelText(/State registration \(IE\)/) as HTMLInputElement).value).toBe("110042490114");
  });

  it("does not ask for the regime: it shows the one of the company, read only, with a link to change it", async () => {
    mocks.get.mockResolvedValue(settings({ crt: 1, taxRegime: "Simples Nacional", missing: ["state_registration"] }));
    renderForm();
    await screen.findByText("This is still missing to issue NF-e:");
    const regime = screen.getByTestId("nfe-regime");
    expect(regime.textContent).toContain("Simples Nacional");
    expect(regime.querySelector("select, input")).toBeNull();
    expect(regime.querySelector("a")?.getAttribute("href")).toBe("/app/companies/c1#fiscal");
    expect(screen.queryByText(/only for Simples Nacional and MEI/)).toBeNull();
  });

  it("shows MEI, and says NF-e is not available for another regime", async () => {
    mocks.get.mockResolvedValue(settings({ crt: 4, taxRegime: "MEI", missing: [] }));
    const first = renderForm();
    await screen.findByText("All set: the company can issue NF-e.");
    expect(screen.getByTestId("nfe-regime").textContent).toContain("MEI");
    first.unmount();
    mocks.get.mockResolvedValue(settings({ crt: null, taxRegime: "Lucro Presumido", missing: ["crt"] }));
    renderForm();
    await screen.findByText(/NF-e is only for Simples Nacional and MEI for now/);
  });

  it("saves the IE without sending any regime, and shows an example as the placeholder", async () => {
    mocks.update.mockResolvedValue(settings({ stateRegistration: "110042490114", crt: 1, missing: [] }));
    renderForm();
    await screen.findByText("This is still missing to issue NF-e:");
    fireEvent.change(screen.getByLabelText(/State registration \(IE\)/), { target: { value: "110042490114" } });
    expect((screen.getByLabelText(/State registration \(IE\)/) as HTMLInputElement).placeholder).toMatch(/^e\.g\. /);
    fireEvent.click(screen.getByRole("button", { name: "Save NF-e data" }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith("c1", expect.objectContaining({ stateRegistration: "110042490114", defaultSeries: 1, defaultCsosn: "102" })));
    expect(mocks.update.mock.calls[0][1]).not.toHaveProperty("crt");
    await screen.findByText("NF-e data saved.");
  });

  it("shows the IE error under the IE field when the API says STATE_REGISTRATION_INVALID", async () => {
    mocks.update.mockRejectedValue(new ApiError(422, "invalid", "STATE_REGISTRATION_INVALID"));
    renderForm();
    await screen.findByText("This is still missing to issue NF-e:");
    fireEvent.change(screen.getByLabelText(/State registration \(IE\)/), { target: { value: "123456789" } });
    fireEvent.click(screen.getByRole("button", { name: "Save NF-e data" }));
    const field = await screen.findByText(messages.ApiErrors.state_registration_invalid);
    expect(field.id).toMatch(/-err$/);
    expect(screen.getByLabelText(/State registration \(IE\)/).getAttribute("aria-invalid")).toBe("true");
  });

  it("only lets an admin change the data", async () => {
    renderForm(false);
    await screen.findByText("Only account admins can change this data.");
    expect(screen.queryByRole("button", { name: "Save NF-e data" })).toBeNull();
    expect((screen.getByLabelText(/State registration \(IE\)/) as HTMLInputElement).disabled).toBe(true);
  });

  it("NFC-e released: shows the NFC-e series and saves it; without it the field is not there", async () => {
    mocks.get.mockResolvedValue(settings({ stateRegistration: "110042490114", crt: 1, missing: [], nfceDefaultSeries: 2 }));
    mocks.update.mockResolvedValue(settings({ stateRegistration: "110042490114", crt: 1, missing: [], nfceDefaultSeries: 3 }));
    const first = renderForm(true, true);
    await screen.findByText("All set: the company can issue NF-e.");
    const field = screen.getByLabelText(/NFC-e series/) as HTMLInputElement;
    expect(field.value).toBe("2");
    fireEvent.change(field, { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "Save NF-e data" }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith("c1", expect.objectContaining({ defaultSeries: 1, nfceDefaultSeries: 3 })));
    first.unmount();
    renderForm(true, false);
    await screen.findByText("All set: the company can issue NF-e.");
    expect(screen.queryByLabelText(/NFC-e series/)).toBeNull();
  });

  it("does not offer the off-line contingency option (it is always on) and never sends it", async () => {
    mocks.get.mockResolvedValue(settings({ stateRegistration: "110042490114", crt: 1, missing: [], nfceAutoOffline: false }));
    mocks.update.mockResolvedValue(settings({ stateRegistration: "110042490114", crt: 1, missing: [] }));
    renderForm(true, true);
    await screen.findByText("All set: the company can issue NF-e.");
    expect(screen.queryByText(/offline contingency/i)).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save NF-e data" }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalled());
    expect(mocks.update.mock.calls[0][1]).not.toHaveProperty("nfceAutoOffline");
  });

  it("the series are digits-only text fields, with no spinner arrows of a number input", async () => {
    mocks.get.mockResolvedValue(settings({ stateRegistration: "110042490114", crt: 1, missing: [] }));
    renderForm(true, true);
    await screen.findByText("All set: the company can issue NF-e.");
    for (const label of [/^Series/, /NFC-e series/]) {
      const field = screen.getByLabelText(label) as HTMLInputElement;
      expect(field.type).toBe("text");
      expect(field.inputMode).toBe("numeric");
      fireEvent.change(field, { target: { value: "1a2b" } });
      expect(field.value).toBe("12");
    }
  });

  it("shows only the SEFAZ warning, never together with the green 'all set'", async () => {
    mocks.get.mockResolvedValue(settings({ stateRegistration: "110042490114", crt: 1, missing: [] }));
    mocks.readiness.mockResolvedValue(readiness({ status: "unavailable" }));
    renderForm();
    await screen.findByText(/Look up the state registration at the CCC/);
    expect(screen.queryByText("All set: the company can issue NF-e.")).toBeNull();
    mocks.readiness.mockResolvedValue(readiness({ status: "sefaz_rejected", sefazCStat: "243", sefazReason: "XML Mal Formado" }));
    fireEvent.click(screen.getByRole("button", { name: /Check at the SEFAZ/ }));
    await screen.findByText("The SEFAZ answered: 243 – XML Mal Formado");
    expect(screen.queryByText("All set: the company can issue NF-e.")).toBeNull();
    expect(screen.queryByText(/Look up the state registration at the CCC/)).toBeNull();
  });

  it("does not show 'all set' while the SEFAZ check is still running", async () => {
    mocks.get.mockResolvedValue(settings({ stateRegistration: "110042490114", crt: 1, missing: [] }));
    mocks.readiness.mockReturnValue(new Promise(() => {}));
    renderForm();
    await screen.findByText("Checking at the SEFAZ…");
    expect(screen.queryByText("All set: the company can issue NF-e.")).toBeNull();
  });

  it("fills the IE the SEFAZ found when the company has none, without saving it", async () => {
    mocks.readiness.mockResolvedValue(readiness({ status: "ie_suggested", suggestedStateRegistration: "110042490114" }));
    renderForm();
    await screen.findByText(/We found state registration 110042490114/);
    expect((screen.getByLabelText(/State registration \(IE\)/) as HTMLInputElement).value).toBe("110042490114");
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("tells a company with no IE that it cannot issue NF-e/NFC-e", async () => {
    mocks.readiness.mockResolvedValue(readiness({ status: "no_registration" }));
    renderForm();
    await screen.findByText(/has no state registration in/);
    expect(screen.getByTestId("nfe-readiness").textContent).toMatch(/use the NFS-e/);
  });

  it("the button asks the SEFAZ again and fills the IE", async () => {
    mocks.readiness.mockResolvedValueOnce(readiness({ status: "no_certificate" })).mockResolvedValue(readiness({ status: "ie_mismatch", stateRegistration: "999", suggestedStateRegistration: "110042490114" }));
    renderForm();
    await screen.findByText(/Upload the digital certificate/);
    fireEvent.click(screen.getByRole("button", { name: /Check at the SEFAZ/ }));
    await screen.findByText(/does not belong to this CNPJ/);
    await waitFor(() => expect((screen.getByLabelText(/State registration \(IE\)/) as HTMLInputElement).value).toBe("110042490114"));
  });

  it("shows what the SEFAZ answered when it refuses the consulta", async () => {
    mocks.readiness.mockResolvedValue(readiness({ status: "sefaz_rejected", sefazCStat: "243", sefazReason: "XML Mal Formado" }));
    renderForm();
    await screen.findByText("The SEFAZ answered: 243 – XML Mal Formado");
  });

  it("says the company is not enabled to issue NF-e when the SEFAZ answers 257, with the real response shape", async () => {
    mocks.get.mockResolvedValue(settings({ stateRegistration: "110042490114", crt: 1, missing: [] }));
    mocks.readiness.mockResolvedValue(readiness({ ready: false, status: "sefaz_rejected", stateRegistration: "110042490114", sefazCStat: "257", sefazReason: "Rejeição: Solicitante não habilitado para emissão da NF-e", checkedAt: "2026-11-28T12:00:00.000Z" }));
    renderForm(true, false);
    await screen.findByText(/is not enabled to issue NF-e at the SEFAZ of/);
    expect(screen.queryByText(/Look up the state registration at the CCC/)).toBeNull();
    expect(screen.queryByText("All set: the company can issue NF-e.")).toBeNull();
  });

  it("shows a neutral message when the check cannot be done", async () => {
    mocks.readiness.mockRejectedValue(new Error("boom"));
    renderForm();
    await screen.findByText(/Look up the state registration at the CCC/);
  });

  it("shows the warning of the SEFAZ after saving, without blocking the save", async () => {
    mocks.update.mockResolvedValue(settings({ stateRegistration: "110042490114", crt: 1, missing: [], registrationWarning: "A inscrição estadual 110042490114 não está habilitada." }));
    renderForm();
    await screen.findByText("This is still missing to issue NF-e:");
    fireEvent.change(screen.getByLabelText(/State registration \(IE\)/), { target: { value: "110042490114" } });
    fireEvent.click(screen.getByRole("button", { name: "Save NF-e data" }));
    await screen.findByText("NF-e data saved.");
    expect(screen.getByText("A inscrição estadual 110042490114 não está habilitada.")).toBeTruthy();
  });

  it("CSOSN 101 asks for the Simples credit rate and does not save without it", async () => {
    mocks.get.mockResolvedValue(settings({ stateRegistration: "110042490114", crt: 1, missing: [] }));
    renderForm();
    await screen.findByText("All set: the company can issue NF-e.");
    fireEvent.change(screen.getByLabelText("Default CSOSN of the items"), { target: { value: "101" } });
    const rate = screen.getByLabelText(/Simples ICMS credit rate/) as HTMLInputElement;
    expect(screen.getByText(/it is in the PGDAS/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save NF-e data" }));
    await screen.findByText("Enter the credit rate (above 0 and up to 100) to use CSOSN 101.");
    expect(mocks.update).not.toHaveBeenCalled();
    mocks.update.mockResolvedValue(settings({ stateRegistration: "110042490114", crt: 1, missing: [], defaultCsosn: "101", pCredSN: 2.5 }));
    fireEvent.change(rate, { target: { value: "2,5" } });
    fireEvent.click(screen.getByRole("button", { name: "Save NF-e data" }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith("c1", expect.objectContaining({ defaultCsosn: "101", pCredSN: 2.5 })));
  });

  it("offers CSOSN 500 and sends no credit rate with it", async () => {
    mocks.get.mockResolvedValue(settings({ stateRegistration: "110042490114", crt: 1, missing: [] }));
    mocks.update.mockResolvedValue(settings({ stateRegistration: "110042490114", crt: 1, missing: [], defaultCsosn: "500" }));
    renderForm();
    await screen.findByText("All set: the company can issue NF-e.");
    fireEvent.change(screen.getByLabelText("Default CSOSN of the items"), { target: { value: "500" } });
    fireEvent.click(screen.getByRole("button", { name: "Save NF-e data" }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalled());
    expect(mocks.update.mock.calls[0][1]).toMatchObject({ defaultCsosn: "500" });
    // Empty field: null clears the rate on the API.
    expect(mocks.update.mock.calls[0][1]).toMatchObject({ pCredSN: null });
  });

  it("shows the credit rate with CSOSN 102 (optional) and sends it when filled", async () => {
    mocks.get.mockResolvedValue(settings({ stateRegistration: "110042490114", crt: 1, missing: [] }));
    mocks.update.mockResolvedValue(settings({ stateRegistration: "110042490114", crt: 1, missing: [], pCredSN: 1.8 }));
    renderForm();
    await screen.findByText("All set: the company can issue NF-e.");
    const rate = screen.getByLabelText(/Simples ICMS credit rate/) as HTMLInputElement;
    expect(screen.getByText(/Used when the note has an item with CSOSN 101/)).toBeTruthy();
    fireEvent.change(rate, { target: { value: "1,8" } });
    fireEvent.click(screen.getByRole("button", { name: "Save NF-e data" }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith("c1", expect.objectContaining({ defaultCsosn: "102", pCredSN: 1.8 })));
  });
});
