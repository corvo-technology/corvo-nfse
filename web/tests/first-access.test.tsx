// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OverviewPage from "@/app/(dashboard)/app/page";
import messages from "@/messages/pt.json";
import { invoice } from "./fixtures";

const api = vi.hoisted(() => ({ companies: vi.fn(), certs: vi.fn(), hasAny: vi.fn(), dps: vi.fn(), overview: vi.fn() }));
const auth = vi.hoisted(() => ({ env: "test", permissions: null as string[] | null }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ tenantId: "t1", fiscalEnvironment: auth.env, can: (p: string) => auth.permissions === null || auth.permissions.includes(p) }) }));
vi.mock("@/lib/api", () => ({ companies: { list: api.companies, dpsSequence: api.dps }, certificates: { list: api.certs }, invoices: { overview: api.overview, hasAny: api.hasAny }, billing: { plan: vi.fn().mockRejectedValue(new Error("off")) }, integrations: { pending: vi.fn().mockResolvedValue([]) }, tenantSettings: { get: vi.fn().mockResolvedValue({ proxyMode: false, proxyModeAvailable: true }) } }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

const empty = { period: "7d", from: "2026-12-17", to: "2026-12-23", timezone: "America/Sao_Paulo", counts: { authorized: 0, rejected: 0, processing: 0 }, dailyActivity: [], recentInvoices: [] };
const renderPage = () => render(<NextIntlClientProvider locale="pt" messages={messages}><OverviewPage /></NextIntlClientProvider>);
const withCompany = () => api.companies.mockResolvedValue({ items: [{ id: "c1", legalName: "Empresa Exemplo Ltda", taxId: "11222333000181", createdAt: "2026-01-01" }] });
const step = () => document.querySelector('[aria-current="step"]') as HTMLElement;
const buttons = () => document.querySelectorAll(".btn-accent");
const shown = () => screen.findByTestId("first-access");

beforeEach(() => {
  auth.env = "test"; auth.permissions = null; localStorage.clear();
  api.companies.mockReset().mockResolvedValue({ items: [] });
  api.certs.mockReset().mockResolvedValue({ items: [] });
  api.hasAny.mockReset().mockResolvedValue(false);
  api.dps.mockReset().mockResolvedValue({ series: "1", lastNumber: 0 });
  api.overview.mockReset().mockResolvedValue(empty);
});
afterEach(cleanup);

describe("first access", () => {
  it("starts on the company, with one green button even beside the office question", async () => {
    renderPage();
    await shown();
    await screen.findByTestId("office-question");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Falta pouco para a primeira nota");
    expect(screen.getByText("Quatro passos para fazer. Você pode parar e continuar depois.")).toBeTruthy();
    expect(step().dataset.step).toBe("company");
    expect(step().textContent).toContain("Cadastre a sua empresa");
    expect(buttons()).toHaveLength(1);
    expect(buttons()[0].getAttribute("href")).toBe("/app/companies?new=1");
    expect(screen.getByRole("link", { name: "Ver como conseguir o A1" })).toBeTruthy();
  });

  it("asks for the certificate once the company exists", async () => {
    withCompany();
    api.certs.mockResolvedValue({ items: [{ status: "expired" }] });
    renderPage();
    await shown();
    expect(screen.getByText(/Um passo pronto, três para fazer/)).toBeTruthy();
    expect(screen.getByText("Empresa cadastrada")).toBeTruthy();
    expect(screen.getByText("Empresa Exemplo Ltda · 11.222.333/0001-81")).toBeTruthy();
    expect(step().dataset.step).toBe("certificate");
    expect(buttons()[0].getAttribute("href")).toBe("/app/companies/c1#certificado");
  });

  it("asks for the numbering, and remembers who never issued", async () => {
    withCompany();
    api.certs.mockResolvedValue({ items: [{ status: "active" }] });
    renderPage();
    await shown();
    expect(step().dataset.step).toBe("dps");
    expect(buttons()[0].getAttribute("href")).toBe("/app/companies/c1#numeracao");
    expect(screen.queryByText("Ainda não tem o certificado?")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Nunca emiti nota" }));
    expect(step().dataset.step).toBe("invoice");
    expect(localStorage.getItem("corvo:onboarding:t1:dpsSkipped:c1")).toBe("1");
  });

  it.each([
    ["test", "Emita uma nota de teste", /Não vale como nota/],
    ["live", "Emita a primeira nota", /vale de verdade/],
  ])("ends on the first invoice, saying what it is worth in %s", async (env, title, text) => {
    auth.env = env;
    withCompany();
    api.certs.mockResolvedValue({ items: [{ status: "active" }] });
    api.dps.mockResolvedValue({ series: "1", lastNumber: 57 });
    renderPage();
    await shown();
    expect(screen.getByText(/Três passos prontos, um para fazer/)).toBeTruthy();
    expect(step().textContent).toContain(title);
    expect(step().textContent).toMatch(text);
    expect(buttons()[0].getAttribute("href")).toBe("/app/invoices/new");
  });

  it("shows the step without a button to who is not allowed to do it", async () => {
    auth.permissions = ["nfse.invoices.view", "nfse.invoices.issue", "nfse.companies.view"];
    withCompany();
    renderPage();
    await shown();
    expect(step().dataset.step).toBe("certificate");
    expect(step().textContent).toContain("Envie o certificado digital");
    expect(buttons()).toHaveLength(0);
  });

  const home = async () => {
    await screen.findByRole("heading", { name: "Início" });
    expect(screen.queryByTestId("first-access")).toBeNull();
  };

  it.each(["test", "live"])("never shows with a note in %s, even without a certificate", async (env) => {
    api.hasAny.mockImplementation(async (asked: string) => asked === env);
    withCompany();
    renderPage();
    await home();
    expect(api.certs).not.toHaveBeenCalled();
    expect(api.dps).not.toHaveBeenCalled();
  });

  it("does not wait when the overview already has a note", async () => {
    api.hasAny.mockReturnValue(new Promise(() => {}));
    api.overview.mockResolvedValue({ ...empty, recentInvoices: [invoice] });
    renderPage();
    await home();
  });

  it("is not offered to who can do none of the steps", async () => {
    auth.permissions = ["nfse.invoices.view"];
    renderPage();
    await home();
    expect(api.hasAny).not.toHaveBeenCalled();
  });

  it("falls back to the home screen when a read fails", async () => {
    api.companies.mockRejectedValue(new Error("500"));
    renderPage();
    await waitFor(() => expect(api.companies).toHaveBeenCalled());
    await home();
  });
});
