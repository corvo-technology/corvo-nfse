// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CompaniesPage from "@/app/(dashboard)/app/companies/page";
import messages from "@/messages/pt.json";

const mocks = vi.hoisted(() => ({ list: vi.fn(), settings: vi.fn(), certs: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ can: () => true }) }));
vi.mock("@/lib/api", () => ({ companies: { list: mocks.list, create: vi.fn(), createBatch: vi.fn() }, tenantSettings: { get: mocks.settings }, officeCertificates: { list: mocks.certs, create: vi.fn(), replace: vi.fn(), remove: vi.fn() } }));
vi.mock("@/components/dashboard/company-form", () => ({ CompanyForm: () => <div /> }));

const settings = (proxyMode: boolean) => ({ proxyMode, proxyModeAvailable: true, defaultDpsSeries: null, effectiveDefaultDpsSeries: proxyMode ? "2" : "1" });
const company = (id: string, extra = {}) => ({ id, legalName: `Empresa ${id}`, taxId: "11222333000181", address: {}, status: "ready", createdAt: "2026-01-01", ...extra });
const certificate = { id: "k1", status: "active", holderName: "Maria Teste", holderKind: "cpf", validFrom: "2026-01-01", validUntil: "2027-10-14", companiesCount: 2, createdAt: "2026-01-01" };
const renderPage = () => render(<NextIntlClientProvider locale="pt" messages={messages}><CompaniesPage /></NextIntlClientProvider>);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.list.mockResolvedValue({ items: [company("a"), company("b", { proxyStatus: "problem" })], hasMore: false, nextCursor: null });
  mocks.certs.mockResolvedValue([certificate]);
});
afterEach(cleanup);

describe("Companies page and the office mode", () => {
  it("shows nothing of the office mode while it is off", async () => {
    mocks.settings.mockResolvedValue(settings(false));
    renderPage();
    await screen.findAllByText("Empresa a");
    await waitFor(() => expect(mocks.settings).toHaveBeenCalled());
    expect(screen.queryByText("Minha procuração")).toBeNull();
    expect(screen.queryByRole("button", { name: /Adicionar em lote/ })).toBeNull();
    expect(screen.queryByLabelText("Procuração com problema")).toBeNull();
    expect(mocks.certs).not.toHaveBeenCalled();
  });

  it("shows Minha procuração, the batch action and the filter when it is on", async () => {
    mocks.settings.mockResolvedValue(settings(true));
    renderPage();
    await screen.findByText("Minha procuração");
    await screen.findByText("Maria Teste");
    expect(screen.getByRole("button", { name: /Adicionar em lote/ })).toBeTruthy();
    expect(screen.getByLabelText("Procuração com problema")).toBeTruthy();
    expect(screen.getByText(/usado por 2 empresas/)).toBeTruthy();
    expect(screen.getAllByText("Procuração com problema").length).toBeGreaterThan(1);
  });

  it("shows a revoked proxy certificate as revoked, not as expired", async () => {
    mocks.settings.mockResolvedValue(settings(true));
    mocks.certs.mockResolvedValue([{ ...certificate, status: "revoked" }]);
    renderPage();
    await screen.findByText("Maria Teste");
    expect(screen.getByText("Revogado")).toBeTruthy();
    expect(screen.queryByText("Vencido")).toBeNull();
  });

  it("asks only for the companies with a problem when the filter is checked", async () => {
    mocks.settings.mockResolvedValue(settings(true));
    renderPage();
    fireEvent.click(await screen.findByLabelText("Procuração com problema"));
    await waitFor(() => expect(mocks.list).toHaveBeenCalledWith(expect.objectContaining({ proxyStatus: "problem" }), expect.anything()));
  });

  it("never shows the holder tax id, only the name", async () => {
    mocks.settings.mockResolvedValue(settings(true));
    renderPage();
    await screen.findByText("Maria Teste");
    expect(screen.getByTestId("office-certificates").textContent).not.toMatch(/\d{3}\.?\d{3}\.?\d{3}-?\d{2}/);
  });

  it("opens the batch dialog", async () => {
    mocks.settings.mockResolvedValue(settings(true));
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: /Adicionar em lote/ }));
    await screen.findByLabelText(/CNPJs, um por linha/);
  });
});
