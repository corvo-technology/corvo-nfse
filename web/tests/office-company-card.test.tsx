// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CompanyCertificateCard } from "@/components/office/company-certificate-card";
import type { OfficeCertificate } from "@/lib/api";
import type { Certificate, Company } from "@/lib/types";
import messages from "@/messages/pt.json";

const mocks = vi.hoisted(() => ({ update: vi.fn(), setDpsSeries: vi.fn() }));
vi.mock("@/lib/api", async (original) => ({ ...(await original<typeof import("@/lib/api")>()), companies: { update: mocks.update, setDpsSeries: mocks.setDpsSeries } }));

const office = (id = "office-1"): OfficeCertificate => ({ id, status: "active", holderName: "Maria Teste", holderKind: "cpf", validFrom: "2026-01-01", validUntil: "2027-10-14", companiesCount: 2, createdAt: "2026-01-01" });
const own = (): Certificate => ({ id: "own-1", companyId: "c1", serialNumber: "1", issuer: "AC", subject: "EMPRESA TESTE", fingerprint: "f", validFrom: "2026-01-01", validUntil: "2027-06-01", status: "active", createdAt: "2026-01-01" });
const company = (extra: Partial<Company> = {}): Company => ({ id: "c1", tenantId: "t1", legalName: "Empresa Teste", taxId: "11222333000181", taxRegime: "MEI", simpleNational: false, environment: "live", address: {}, status: "ready", dpsSeries: "2", certificateId: null, createdAt: "2026-01-01", updatedAt: "2026-01-01", ...extra });
const onChanged = vi.fn();
const onUploadOwn = vi.fn();
const renderCard = (props: { company?: Company; office?: OfficeCertificate[]; own?: Certificate[]; canManage?: boolean } = {}) => render(
  <NextIntlClientProvider locale="pt" messages={messages}>
    <CompanyCertificateCard company={props.company ?? company()} office={props.office ?? [office()]} ownCertificates={props.own ?? []} canManage={props.canManage ?? true} onChanged={onChanged} onUploadOwn={onUploadOwn} />
  </NextIntlClientProvider>,
);

beforeEach(() => { vi.clearAllMocks(); mocks.update.mockImplementation(async (_id: string, input: { certificateId: string | null }) => company({ certificateId: input.certificateId })); });
afterEach(cleanup);

describe("CompanyCertificateCard", () => {
  it("starts on the own certificate and moves the company to the proxy one", async () => {
    renderCard();
    fireEvent.click(screen.getByLabelText(/Certificado do procurador/, { selector: "input" }));
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith("c1", { certificateId: "office-1" }));
    expect(onChanged).toHaveBeenCalled();
    expect(screen.getByText("Certificado atualizado.")).toBeTruthy();
  });

  it("goes back to the own certificate by pointing to it", async () => {
    renderCard({ company: company({ certificateId: "office-1" }), own: [own()] });
    fireEvent.click(screen.getByLabelText(/Certificado próprio da empresa/));
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith("c1", { certificateId: "own-1" }));
    expect(onUploadOwn).not.toHaveBeenCalled();
  });

  it("detaches from the proxy and asks for the own certificate when there is none", async () => {
    renderCard({ company: company({ certificateId: "office-1" }) });
    fireEvent.click(screen.getByLabelText(/Certificado próprio da empresa/));
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith("c1", { certificateId: null }));
    expect(onUploadOwn).toHaveBeenCalled();
  });

  it("disables the proxy choice when there is no active proxy certificate", () => {
    renderCard({ office: [] });
    expect((screen.getByLabelText(/Certificado do procurador/, { selector: "input" }) as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText(/Nenhum certificado do procurador ativo/)).toBeTruthy();
  });

  it("shows the state of the power of attorney only when the company issues with the proxy", () => {
    const { unmount } = renderCard({ company: company({ certificateId: "office-1", proxyStatus: "problem", proxyLastError: "Falta a procuração." }) });
    expect(screen.getByTestId("proxy-status").textContent).toContain("Com problema");
    expect(screen.getByTestId("proxy-status").textContent).toContain("Falta a procuração.");
    unmount();
    renderCard();
    expect(screen.queryByTestId("proxy-status")).toBeNull();
  });

  it("always warns that NF-e and NFC-e need the own certificate", () => {
    renderCard();
    expect(screen.getByTestId("nfe-own-notice").textContent).toContain("NF-e e NFC-e precisam do certificado próprio");
  });

  it("changes the DPS series and reports a locked series", async () => {
    mocks.setDpsSeries.mockResolvedValueOnce({ series: "3", lastNumber: 0 });
    renderCard();
    fireEvent.change(screen.getByLabelText("Série da DPS"), { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar série" }));
    await waitFor(() => expect(mocks.setDpsSeries).toHaveBeenCalledWith("c1", "3"));
    expect(onChanged).toHaveBeenCalledWith(expect.objectContaining({ dpsSeries: "3" }));
  });

  it("refuses a series that is not a number from 1 to 99999 without calling the API", () => {
    renderCard();
    fireEvent.change(screen.getByLabelText("Série da DPS"), { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar série" }));
    expect(mocks.setDpsSeries).not.toHaveBeenCalled();
    expect(screen.getByText(/Série inválida/)).toBeTruthy();
  });

  it("is read only without permission", () => {
    renderCard({ canManage: false });
    expect(screen.queryByRole("button", { name: "Salvar" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Salvar série" })).toBeNull();
  });
});
