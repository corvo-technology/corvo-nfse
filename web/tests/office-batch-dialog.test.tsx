// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BatchCompaniesDialog } from "@/components/office/batch-companies-dialog";
import type { OfficeCertificate } from "@/lib/api";
import messages from "@/messages/pt.json";

const mocks = vi.hoisted(() => ({ createBatch: vi.fn() }));
vi.mock("@/lib/api", async (original) => ({ ...(await original<typeof import("@/lib/api")>()), companies: { createBatch: mocks.createBatch } }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));

const cert = (id: string, status: OfficeCertificate["status"] = "active"): OfficeCertificate => ({ id, status, holderName: "Maria Teste", holderKind: "cpf", validFrom: "2026-01-01", validUntil: "2027-10-14", companiesCount: 2, createdAt: "2026-01-01" });
const onDone = vi.fn();
const onClose = vi.fn();
const renderDialog = (certificates = [cert("cert-1")]) => render(<NextIntlClientProvider locale="pt" messages={messages}><BatchCompaniesDialog open onClose={onClose} certificates={certificates} defaultSeries="2" onDone={onDone} /></NextIntlClientProvider>);
const type = (value: string) => fireEvent.change(screen.getByLabelText(/CNPJs, um por linha/), { target: { value } });

beforeEach(() => { vi.clearAllMocks(); });
afterEach(cleanup);

describe("BatchCompaniesDialog", () => {
  it("previews the lines and excludes invalid and repeated CNPJs from the count", () => {
    renderDialog();
    type("11222333000181\n12345678000100\n11222333000181");
    expect(screen.getByText("Prévia: 1 CNPJ pronto")).toBeTruthy();
    expect(screen.getByText("CNPJ inválido")).toBeTruthy();
    expect(screen.getByText("Repetido na lista")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cadastrar 1 empresa" })).toBeTruthy();
  });

  it("sends only the valid rows with the chosen certificate and the rate", async () => {
    mocks.createBatch.mockResolvedValue({ created: 1, exists: 0, errors: 0, results: [{ cnpj: "11222333000181", status: "created", companyId: "c1" }] });
    renderDialog();
    type("11222333000181;6,54\n123");
    fireEvent.click(screen.getByRole("button", { name: "Cadastrar 1 empresa" }));
    await screen.findByTestId("batch-result");
    expect(mocks.createBatch).toHaveBeenCalledWith({ items: [{ cnpj: "11222333000181", aliquota: "6.54" }], certificateId: "cert-1" });
  });

  it("picks the first active certificate even when the list arrives after the dialog was mounted", async () => {
    mocks.createBatch.mockResolvedValue({ created: 1, exists: 0, errors: 0, results: [{ cnpj: "11222333000181", status: "created" }] });
    const view = renderDialog([]);
    view.rerender(<NextIntlClientProvider locale="pt" messages={messages}><BatchCompaniesDialog open onClose={onClose} certificates={[cert("cert-9")]} defaultSeries="2" onDone={onDone} /></NextIntlClientProvider>);
    type("11222333000181");
    fireEvent.click(screen.getByRole("button", { name: "Cadastrar 1 empresa" }));
    await screen.findByTestId("batch-result");
    expect(mocks.createBatch).toHaveBeenCalledWith({ items: [{ cnpj: "11222333000181" }], certificateId: "cert-9" });
  });

  it("shows a malformed rate as a problem and does not send that line", () => {
    renderDialog();
    type("11222333000181;abc\n11444777000161");
    expect(screen.getByText("Alíquota inválida")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cadastrar 1 empresa" })).toBeTruthy();
  });

  it("leaves the certificate out when each company will upload its own", async () => {
    mocks.createBatch.mockResolvedValue({ created: 1, exists: 0, errors: 0, results: [{ cnpj: "11222333000181", status: "created" }] });
    renderDialog();
    type("11222333000181");
    fireEvent.change(screen.getByLabelText("Certificado para emitir NFS-e"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Cadastrar 1 empresa" }));
    await screen.findByTestId("batch-result");
    expect(mocks.createBatch).toHaveBeenCalledWith({ items: [{ cnpj: "11222333000181" }] });
  });

  it("shows the result of each row, with the reason of the ones that failed", async () => {
    mocks.createBatch.mockResolvedValue({
      created: 1, exists: 1, errors: 1,
      results: [
        { cnpj: "11222333000181", status: "created", companyId: "c1" },
        { cnpj: "11444777000161", status: "exists" },
        { cnpj: "45723174000110", status: "error", code: "SIMPLES_RATE_REQUIRED" },
      ],
    });
    renderDialog();
    type("11222333000181\n11444777000161\n45723174000110");
    fireEvent.click(screen.getByRole("button", { name: "Cadastrar 3 empresas" }));
    await screen.findByText("1 empresa criada, 1 já existiam, 1 erro.");
    expect(screen.getByText(/informe a alíquota/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Abrir" }).getAttribute("href")).toBe("/app/companies/c1");
    fireEvent.click(screen.getByRole("button", { name: "Concluir" }));
    expect(onDone).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it("blocks more than 100 CNPJs", () => {
    renderDialog();
    const distinct = Array.from({ length: 101 }, (_, i) => String(10000000 + i).padStart(8, "0") + "0001");
    const withCheck = distinct.map((base) => {
      const calc = (digits: string) => { const weights = digits.length === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]; const sum = [...digits].reduce((acc, d, i) => acc + Number(d) * weights[i], 0); const r = sum % 11; return r < 2 ? 0 : 11 - r; };
      const d1 = calc(base); const d2 = calc(base + d1);
      return base + d1 + d2;
    });
    type(withCheck.join("\n"));
    expect(screen.getByRole("alert").textContent).toContain("no máximo 100");
    expect((screen.getByRole("button", { name: /Cadastrar/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("explains an error of the whole call", async () => {
    mocks.createBatch.mockRejectedValue(new Error("boom"));
    renderDialog();
    type("11222333000181");
    fireEvent.click(screen.getByRole("button", { name: "Cadastrar 1 empresa" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Não foi possível cadastrar o lote"));
  });
});
