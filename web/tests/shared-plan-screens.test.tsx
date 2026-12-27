// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider, useTranslations } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import NewInvoicePage from "@/app/(dashboard)/app/invoices/new/page";
import { Sidebar } from "@/components/dashboard/sidebar";
import { ApiError } from "@/lib/api";
import { SharedPlanProvider } from "@/lib/shared-plan";
import { SupportContactsProvider } from "@/lib/support-contacts-context";
import { readSupportContacts } from "@/lib/support-contacts";
import { useApiErrorText } from "@/lib/use-api-error";
import type { Company } from "@/lib/types";
import messages from "@/messages/pt.json";

const mocks = vi.hoisted(() => ({ list: vi.fn(), create: vi.fn(), usage: vi.fn(), ask: vi.fn(), plan: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), back: vi.fn() }), usePathname: () => "/app" }));
vi.mock("@/lib/use-referral-menu", () => ({ useReferralMenu: () => false }));
vi.mock("@/lib/auth", () => ({
  useAuth: () => ({ can: () => true, fiscalEnvironment: "live", tenantId: "bakery", session: { activeTenantId: "bakery", availableTenants: [{ tenantId: "bakery", establishmentName: "Padaria Modelo", sharesPlan: true }] } }),
}));
vi.mock("@/lib/api", async (original) => {
  const api = await original<typeof import("@/lib/api")>();
  return {
    ...api,
    billing: { plan: mocks.plan },
    workspaces: { ...api.workspaces, usage: mocks.usage, requestLimit: mocks.ask },
    companies: { list: mocks.list },
    invoices: { create: mocks.create, list: async () => ({ items: [] }) },
    customers: { find: async () => null, registry: async () => null, list: async () => ({ items: [], hasMore: false, nextCursor: null }) },
    serviceFavorites: { list: async () => [] },
  };
});

const company = { id: "company-1", tenantId: "t", legalName: "Padaria Modelo LTDA", taxId: "11222333000181", environment: "live", status: "ready", address: {}, municipalityCode: "3550308", defaultServiceCode: "010101", setupGaps: [] } as unknown as Company;
const shared = { role: "shared" as const, used: 50, monthlyLimit: 50, remaining: 0, periodEnd: "2027-01-05T12:00:00.000Z", payerContactName: "Maria Exemplo" };

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear(); localStorage.clear();
  window.history.replaceState(null, "", "/app/invoices/new");
  HTMLElement.prototype.scrollIntoView = vi.fn();
  mocks.list.mockResolvedValue({ items: [company], hasMore: false, nextCursor: null });
  mocks.usage.mockResolvedValue(shared);
  mocks.ask.mockResolvedValue({ requested: false, alreadyRequested: true });
});
afterEach(cleanup);

const wrap = (node: React.ReactNode) => render(
  <NextIntlClientProvider locale="pt" messages={messages}>
    <SharedPlanProvider value><SupportContactsProvider contacts={readSupportContacts({ SUPPORT_EMAIL: "help@example.com" })}>{node}</SupportContactsProvider></SharedPlanProvider>
  </NextIntlClientProvider>,
);
const fill = (label: RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const issue = async () => {
  wrap(<NewInvoicePage />);
  await screen.findByText(/^Emitindo por/);
  fill(/CPF ou CNPJ/, "52998224725"); fill(/^Nome/, "Loja Amostra"); fill(/^E-mail/, "loja@example.test"); fill(/^Valor/, "10000");
  fill(new RegExp(`^${messages.InvoiceIssue.description}`), "Consultoria");
  fireEvent.click(screen.getByRole("button", { name: messages.InvoiceIssue.submit }));
};

describe("issuing with the limit used up", () => {
  it("explains above the form, keeps what was typed and asks the payer", async () => {
    mocks.create.mockRejectedValue(new ApiError(422, "limit", "ERROR_WORKSPACE_LIMIT_REACHED"));
    await issue();
    expect(await screen.findByText("O limite deste mês acabou")).toBeTruthy();
    expect(await screen.findByText(/O workspace Padaria Modelo já usou as 50 notas do limite\. O limite renova em 5 de janeiro\./)).toBeTruthy();
    expect(screen.getByText("Para emitir antes disso, peça para Maria Exemplo aumentar o limite.")).toBeTruthy();
    expect((screen.getByLabelText(/^Valor/) as HTMLInputElement).value).toBe("100,00");
    fireEvent.click(screen.getByRole("button", { name: "Pedir mais notas" }));
    expect(await screen.findByText("Pedido enviado.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Pedir mais notas" })).toBeNull();
  });

  it("lets the person try the request again when it fails", async () => {
    mocks.create.mockRejectedValue(new ApiError(422, "limit", "ERROR_WORKSPACE_LIMIT_REACHED"));
    mocks.ask.mockRejectedValue(new ApiError(500, "x"));
    await issue();
    fireEvent.click(await screen.findByRole("button", { name: "Pedir mais notas" }));
    expect(await screen.findByText("Não foi possível enviar o pedido. Tente de novo.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Pedir mais notas" })).toBeTruthy();
  });

  it("never asks to buy when the plan itself ran out", async () => {
    mocks.create.mockRejectedValue(new ApiError(402, "no credits", "ERROR_INSUFFICIENT_CREDITS"));
    await issue();
    expect(await screen.findByText("Sem notas disponíveis")).toBeTruthy();
    await waitFor(() => expect(screen.getByText(/fale com Maria Exemplo/)).toBeTruthy());
    expect(document.body.textContent).not.toMatch(/Compre/);
  });
});

describe("nothing about price in a shared workspace", () => {
  it("has no plan item, and a balance that is only what is left of the limit", async () => {
    mocks.usage.mockResolvedValue({ ...shared, used: 40, remaining: 10 });
    wrap(<Sidebar activePath="/app" open onClose={() => undefined} />);
    expect((await screen.findByTestId("notes-available")).textContent).toBe("10");
    expect(screen.getByText("Restam 10 de 50 do limite")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Plano" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Comprar notas" })).toBeNull();
    expect(mocks.plan).not.toHaveBeenCalled();
  });

  it("swaps the error texts that ask to buy", () => {
    function Text() {
      const text = useApiErrorText();
      const t = useTranslations("Common");
      return <p data-testid="text">{text(new ApiError(402, "x", "ERROR_INSUFFICIENT_CREDITS"), t("retry"))}</p>;
    }
    wrap(<Text />);
    expect(screen.getByTestId("text").textContent).toBe(messages.ApiErrors.shared_no_notes);
  });
});
