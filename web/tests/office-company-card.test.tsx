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
const own = (): Certificate => ({ id: "own-1", companyId: "c1", serialNumber: "1", issuer: "AC", subject: "EMPRESA TESTE", fingerprint: "f", validFrom: "2026-01-01", validUntil: "2027-06-01", status: "active", purpose: "company", createdAt: "2026-01-01" });
const shared = (): Certificate => ({ ...own(), id: "office-1", companyId: "", subject: "MARIA TESTE", purpose: "proxy" });
const company = (extra: Partial<Company> = {}): Company => ({ id: "c1", tenantId: "t1", legalName: "Empresa Teste", taxId: "11222333000181", taxRegime: "MEI", simpleNational: false, environment: "live", address: {}, status: "ready", dpsSeries: "2", certificateId: null, createdAt: "2026-01-01", updatedAt: "2026-01-01", ...extra });
const onChanged = vi.fn();
const onUploadOwn = vi.fn();
const renderCard = (props: { company?: Company; office?: OfficeCertificate[]; own?: Certificate[]; canManage?: boolean; officeFailed?: boolean } = {}) => render(
  <NextIntlClientProvider locale="pt" messages={messages}>
    <CompanyCertificateCard company={props.company ?? company()} office={props.office ?? [office()]} ownCertificates={props.own ?? []} canManage={props.canManage ?? true} officeFailed={props.officeFailed} onChanged={onChanged} onUploadOwn={onUploadOwn} />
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

  it("is read only without permission", () => {
    renderCard({ canManage: false });
    expect(screen.queryByRole("button", { name: "Salvar" })).toBeNull();
  });
  it("goes back to own when the company uses the proxy and the API lists only the shared certificate", async () => {
    renderCard({ company: company({ certificateId: "office-1" }), own: [shared()] });
    fireEvent.click(screen.getByLabelText(/Certificado próprio da empresa/));
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith("c1", { certificateId: null }));
    expect(onUploadOwn).toHaveBeenCalled();
  });

  it("does not take the shared certificate for the own one", () => {
    renderCard({ own: [shared()] });
    expect(screen.getByText(/Nenhum certificado próprio enviado ainda/)).toBeTruthy();
  });

  it("follows the proxy certificate when the list of office certificates arrives after the first render", () => {
    const view = renderCard({ company: company({ certificateId: "office-1" }), office: [] });
    view.rerender(
      <NextIntlClientProvider locale="pt" messages={messages}>
        <CompanyCertificateCard company={company({ certificateId: "office-1" })} office={[office()]} ownCertificates={[]} canManage onChanged={onChanged} onUploadOwn={onUploadOwn} />
      </NextIntlClientProvider>,
    );
    expect((screen.getByLabelText(/Certificado do procurador/, { selector: "input" }) as HTMLInputElement).checked).toBe(true);
    expect(screen.getByTestId("proxy-status")).toBeTruthy();
  });

  it("warns, and does not pretend the certificate is the own one, when the office certificates failed to load", () => {
    renderCard({ company: company({ certificateId: "office-1" }), office: [], officeFailed: true });
    expect(screen.getByRole("alert").textContent).toContain("Não foi possível carregar os certificados do procurador");
    expect((screen.getByRole("button", { name: "Salvar" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
