// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";
import HealthPage from "@/app/(dashboard)/app/admin/saude/page";
import { BusinessNumbers } from "@/components/admin/business-numbers";
import type { PlatformBusiness, PlatformHealth } from "@/lib/platform-admin";
import messages from "@/messages/en.json";

const mocks = vi.hoisted(() => ({ health: vi.fn(), business: vi.fn() }));
vi.mock("@/lib/platform-admin", async (original) => ({
  ...(await original<typeof import("@/lib/platform-admin")>()),
  platformAdmin: { health: mocks.health, business: mocks.business },
}));

const th = messages.Admin.health;
const tb = messages.Admin.business;

const finding = (over: Partial<PlatformHealth["open"][number]> = {}) => ({
  id: "f1", code: "nota_travada", targetKey: "tenant-1", count: 3, ids: ["inv-a", "inv-b"], extra: {},
  firstSeenAt: "2026-12-12T10:00:00Z", lastSeenAt: "2026-12-12T14:00:00Z", resolvedAt: null, ...over,
});

function renderUi(ui: React.ReactElement) {
  return render(<NextIntlClientProvider locale="en" messages={messages}>{ui}</NextIntlClientProvider>);
}
afterEach(() => { cleanup(); mocks.health.mockReset(); mocks.business.mockReset(); });

describe("HealthPage", () => {
  it("sem problemas abertos mostra o estado vazio", async () => {
    mocks.health.mockResolvedValue({ monitorEnabled: true, open: [], resolvedLast24h: [] } satisfies PlatformHealth);
    renderUi(<HealthPage />);
    expect(await screen.findByText(th.none)).toBeTruthy();
    expect(screen.getByText(th.noneResolved)).toBeTruthy();
    expect(screen.queryByText(th.off)).toBeNull();
  });

  it("lista abertos e resolvidos com texto simples", async () => {
    mocks.health.mockResolvedValue({
      monitorEnabled: true,
      open: [finding(), finding({ id: "f2", code: "webhook_entrada_falhando", targetKey: "woovi", count: 1, ids: [] })],
      resolvedLast24h: [finding({ id: "f3", code: "fila_emissao_parada", targetKey: "global", resolvedAt: "2026-12-12T12:00:00Z" })],
    } satisfies PlatformHealth);
    renderUi(<HealthPage />);
    const open = within(await screen.findByRole("region", { name: th.open }));
    expect(open.getByText(th.codes.nota_travada.title)).toBeTruthy();
    expect(open.getByText(th.codes.webhook_entrada_falhando.title)).toBeTruthy();
    expect(open.getByText(/Workspace tenant-1/)).toBeTruthy();
    expect(open.getByText(/Provider woovi/)).toBeTruthy();
    expect(open.getByText(/inv-a, inv-b/)).toBeTruthy();
    const resolved = within(screen.getByRole("region", { name: th.resolved }));
    expect(resolved.getByText(th.codes.fila_emissao_parada.title)).toBeTruthy();
    expect(resolved.getByText(/Whole platform/)).toBeTruthy();
    expect(screen.queryByText(th.none)).toBeNull();
  });

  it("vigia desligada diz qual variável ligar", async () => {
    mocks.health.mockResolvedValue({ monitorEnabled: false, open: [], resolvedLast24h: [] } satisfies PlatformHealth);
    renderUi(<HealthPage />);
    expect(await screen.findByText(th.off)).toBeTruthy();
    expect(screen.getByText(/MONITOR_ENABLED=true/)).toBeTruthy();
    expect(screen.queryByText(th.none)).toBeNull();
  });

  it("código desconhecido não quebra a tela", async () => {
    mocks.health.mockResolvedValue({ monitorEnabled: true, open: [finding({ code: "novo_codigo" })], resolvedLast24h: [] } satisfies PlatformHealth);
    renderUi(<HealthPage />);
    expect(await screen.findByText("Unrecognized problem (novo_codigo)")).toBeTruthy();
  });

  it("falha ao carregar mostra erro", async () => {
    mocks.health.mockRejectedValue(new Error("x"));
    renderUi(<HealthPage />);
    expect(await screen.findByText(th.loadFailed)).toBeTruthy();
  });
});

const BUSINESS: PlatformBusiness = {
  monthStart: "2026-12-01T03:00:00Z",
  billing: {
    activeSubscribers: { total: 5, byPlan: [{ planSlug: "solo", count: 3 }, { planSlug: "equipe", count: 2 }], byMethod: { card: 4, pix: 1 } },
    mrrCents: 29970, newThisMonth: 2, canceledThisMonth: 1, revenueThisMonthCents: 45000, abandonedCheckouts: 7,
  },
  documents: { nfse: { authorized: 120, rejected: 4 }, nfe: { authorized: 8, rejected: 1 }, nfce: { authorized: 30, rejected: 2 } },
};

describe("BusinessNumbers", () => {
  it("mostra assinantes, MRR, receita e notas por tipo", async () => {
    mocks.business.mockResolvedValue(BUSINESS);
    renderUi(<BusinessNumbers />);
    const billing = within(await screen.findByRole("region", { name: tb.title }));
    expect(billing.getByText("5")).toBeTruthy();
    expect(billing.getByText("R$299.70", { exact: false })).toBeTruthy();
    expect(billing.getByText("R$450.00", { exact: false })).toBeTruthy();
    expect(billing.getByText("7")).toBeTruthy();
    expect(billing.getByText("solo")).toBeTruthy();
    expect(billing.getByText(tb.card)).toBeTruthy();
    const docs = within(screen.getByRole("region", { name: tb.docs }));
    for (const label of [tb.nfse, tb.nfe, tb.nfce]) expect(docs.getByText(label)).toBeTruthy();
    expect(docs.getByText("120")).toBeTruthy();
    expect(docs.getByText("30")).toBeTruthy();
  });

  it("sem billing (self-hosted) só aparecem as notas", async () => {
    mocks.business.mockResolvedValue({ ...BUSINESS, billing: null });
    renderUi(<BusinessNumbers />);
    await screen.findByRole("region", { name: tb.docs });
    expect(screen.queryByRole("region", { name: tb.title })).toBeNull();
    expect(screen.queryByText(tb.mrr)).toBeNull();
  });

  it("falha mostra aviso sem derrubar a página", async () => {
    mocks.business.mockRejectedValue(new Error("x"));
    renderUi(<BusinessNumbers />);
    await waitFor(() => expect(screen.getByText(tb.loadFailed)).toBeTruthy());
  });
});
