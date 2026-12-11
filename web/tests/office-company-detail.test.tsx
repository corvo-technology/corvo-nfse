// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CompanyDetailPage from "@/app/(dashboard)/app/companies/[id]/page";
import messages from "@/messages/pt.json";

const mocks = vi.hoisted(() => ({ get: vi.fn(), certs: vi.fn(), settings: vi.fn(), office: vi.fn(), deleteCert: vi.fn(), manage: true, noCertView: false }));
vi.mock("next/navigation", () => ({ useParams: () => ({ id: "c1" }), useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ can: (permission: string) => permission !== "nfe.documents.view" && !(mocks.noCertView && permission.startsWith("nfse.certificates")) }) }));
vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  companies: { get: mocks.get, update: vi.fn(), setDpsSeries: vi.fn(), delete: vi.fn() },
  certificates: { list: mocks.certs, delete: mocks.deleteCert },
  tenantSettings: { get: mocks.settings },
  officeCertificates: { list: mocks.office },
}));
vi.mock("@/components/companies/municipality-agreement-notice", () => ({ MunicipalityAgreementNotice: () => null }));
vi.mock("@/components/dashboard/company-form", () => ({ CompanyForm: () => null }));
vi.mock("@/components/companies/dps-sequence-card", () => ({ DpsSequenceCard: () => null }));
vi.mock("@/components/companies/mei-limit-card", () => ({ MeiLimitCard: () => null }));
vi.mock("@/components/companies/accountant-package-card", () => ({ AccountantPackageCard: () => null }));
vi.mock("@/components/companies/nfe-settings-form", () => ({ NfeSettingsForm: () => null }));
vi.mock("@/components/dashboard/certificate-upload", () => ({ CertificateUpload: () => null }));
vi.mock("@/components/dashboard/company-fiscal-guide", () => ({ CompanyFiscalGuide: () => null }));
vi.mock("@/components/dashboard/company-fiscal-setup", () => ({ CompanyFiscalSetup: () => null }));

const company = { id: "c1", tenantId: "t1", legalName: "Empresa Teste", taxId: "11222333000181", taxRegime: "MEI", simpleNational: false, environment: "live", address: {}, status: "ready", dpsSeries: "2", certificateId: "office-1", proxyStatus: "ok", createdAt: "2026-01-01", updatedAt: "2026-01-01" };
const shared = { id: "office-1", companyId: "", serialNumber: "1", issuer: "AC", subject: "MARIA TESTE", fingerprint: "f", validFrom: "2026-01-01", validUntil: "2099-06-01", status: "active", purpose: "proxy", createdAt: "2026-01-01" };
const office = { id: "office-1", status: "active", holderName: "Maria Teste", holderKind: "cpf", validFrom: "2026-01-01", validUntil: "2099-10-14", companiesCount: 2, createdAt: "2026-01-01" };
const renderPage = () => render(<NextIntlClientProvider locale="pt" messages={messages}><CompanyDetailPage /></NextIntlClientProvider>);

beforeEach(() => {
  vi.clearAllMocks(); mocks.manage = true; mocks.noCertView = false;
  mocks.get.mockResolvedValue(company);
  mocks.certs.mockResolvedValue({ items: [shared], hasMore: false, nextCursor: null });
  mocks.settings.mockResolvedValue({ proxyMode: true, proxyModeAvailable: true, defaultDpsSeries: null, effectiveDefaultDpsSeries: "2" });
  mocks.office.mockResolvedValue([office]);
});
afterEach(cleanup);

describe("Company page in the office mode", () => {
  it("calls the shared certificate a detach, not a revoke", async () => {
    renderPage();
    const detach = await screen.findByRole("button", { name: "Desvincular" });
    expect(screen.queryByRole("button", { name: "Revogar" })).toBeNull();
    fireEvent.click(detach);
    expect(screen.getByText(/só deixa de ser usado por esta empresa/)).toBeTruthy();
    expect(screen.queryByText(/será revogado/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Confirmar" }));
    await waitFor(() => expect(mocks.deleteCert).toHaveBeenCalledWith("c1", "office-1"));
  });

  it("keeps Revogar for the company's own certificate", async () => {
    mocks.get.mockResolvedValue({ ...company, certificateId: null });
    mocks.certs.mockResolvedValue({ items: [{ ...shared, id: "own-1", purpose: "company", companyId: "c1" }], hasMore: false, nextCursor: null });
    renderPage();
    await screen.findByRole("button", { name: "Revogar" });
    expect(screen.queryByRole("button", { name: "Desvincular" })).toBeNull();
  });

  it("shows the series in its own block, without the certificate permission", async () => {
    mocks.noCertView = true;
    renderPage();
    await screen.findByLabelText("Série da DPS");
    expect(screen.queryByTestId("company-office-card")).toBeNull();
  });

  it("warns when the office certificates could not be loaded", async () => {
    mocks.office.mockRejectedValue(new Error("down"));
    renderPage();
    await screen.findByText(/Não foi possível carregar os certificados do procurador/);
  });
});
