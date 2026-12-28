// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import UsagePage from "@/app/(dashboard)/app/settings/usage/page";
import { SettingsTabs } from "@/components/settings/settings-tabs";
import { ApiError, billing, workspaces } from "@/lib/api";
import { CLOUD_DEFAULT_CONFIG } from "@/lib/deployment-config";
import { DeploymentConfigProvider } from "@/lib/deployment-config-context";
import { proxyRoutes } from "@/lib/proxy-routes";
import messages from "@/messages/pt.json";

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), replace: vi.fn(), isOwner: true, sharesPlan: false as boolean | undefined }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: mocks.replace, push: vi.fn() }), usePathname: () => "/app/settings/usage" }));
vi.mock("@/lib/auth", () => ({
  useAuth: () => ({ session: { activeTenantId: "studio", availableTenants: [{ tenantId: "studio", establishmentName: "Estúdio Exemplo", isOwner: mocks.isOwner, sharesPlan: mocks.sharesPlan }] }, can: () => true, tenantId: "studio", fiscalEnvironment: "live" }),
}));

// "Cartão e recibos" has its own tests (settings-portal); here only where it sits.
vi.mock("@/components/settings/payments-section", () => ({ PaymentsSection: () => <div data-testid="payments-section" /> }));

const rows = [
  { id: "bakery", name: "Padaria Modelo", isPrincipal: false, used: 40, monthlyLimit: 50, remaining: 10 },
  { id: "studio", name: "Estúdio Exemplo", isPrincipal: true, used: 20, monthlyLimit: null, remaining: null },
  { id: "shop", name: "Loja Amostra", isPrincipal: false, used: 10, monthlyLimit: null, remaining: null },
];
const payer = { role: "payer", planName: "Equipe", planSlug: "equipe", included: 250, used: 70, remaining: 180, avulsoBalance: 7, periodStart: "2026-12-05T03:00:00.000Z", periodEnd: "2027-01-05T03:00:00.000Z", workspaces: rows };
const shared = { role: "shared", used: 40, monthlyLimit: 50, remaining: 10, periodEnd: "2027-01-05T12:00:00.000Z", payerContactName: "Maria Exemplo", workspaces: [] };
const json = (data: unknown, status = 200) => new Response(JSON.stringify(status < 400 ? { data } : data), { status, headers: { "Content-Type": "application/json" } });
let answer: unknown = payer;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.isOwner = true;
  mocks.sharesPlan = false;
  answer = payer;
  window.history.replaceState(null, "", "/app/settings/usage");
  vi.stubGlobal("fetch", mocks.fetch.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/auth/session")) return json({ csrfToken: "csrf" });
    if (url.includes("/billing/usage/entries")) return json([]);
    if ((init?.method ?? "GET") === "GET") return json(answer);
    return json({ id: "bakery" });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const wrap = (node: React.ReactNode, billingEnabled = true) => render(
  <DeploymentConfigProvider config={{ ...CLOUD_DEFAULT_CONFIG, billingEnabled }}>
    <NextIntlClientProvider locale="pt" messages={messages}>{node}</NextIntlClientProvider>
  </DeploymentConfigProvider>,
);
const patches = () => mocks.fetch.mock.calls.filter(([, init]) => init?.method === "PATCH");

describe("Uso on the principal", () => {
  it("shows the plan's month, who uses it and the avulsas", async () => {
    wrap(<UsagePage />);
    expect(await screen.findByRole("heading", { name: "Plano Equipe" })).toBeTruthy();
    expect(screen.getByRole("progressbar", { name: "Notas de serviço: 70 de 250" })).toBeTruthy();
    expect(screen.getByText("Entram quando uma cota acaba.")).toBeTruthy();
    expect(screen.getByText("Renova em 5 de janeiro")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Comprar notas" }).getAttribute("href")).toBe("/app/billing");
    const table = screen.getByRole("table");
    const lines = within(table).getAllByRole("row").slice(1);
    // The principal comes first and has no action.
    expect(lines[0].textContent).toContain("É o principal");
    expect(within(lines[0]).queryByRole("button")).toBeNull();
    expect(lines[1].textContent).toContain("40 de 50");
    expect(within(lines[1]).getByRole("progressbar", { name: "Padaria Modelo: 40 de 50 notas do limite" }).firstElementChild!.className).toContain("bg-warn");
    expect(within(lines[2]).getByRole("button", { name: "Definir limite: Loja Amostra" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Extrato de uso" })).toBeTruthy();
    expect(screen.getByTestId("payments-section")).toBeTruthy();
    expect(screen.getByTestId("avulso-balance").textContent).toBe("7 notas avulsas guardadas");
    expect(screen.getByText("As notas dos outros workspaces estão na tabela acima.")).toBeTruthy();
  });

  it("offers to create a workspace when nothing shares the plan", async () => {
    answer = { ...payer, workspaces: [rows[1]] };
    wrap(<UsagePage />);
    expect(await screen.findByText("Use este plano em outro workspace")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByRole("button", { name: "Criar workspace" })).toBeTruthy();
    expect(screen.getByTestId("avulso-balance")).toBeTruthy();
    expect(screen.queryByText("As notas dos outros workspaces estão na tabela acima.")).toBeNull();
  });

  it("keeps the avulsas and does not sell them on an unlimited plan", async () => {
    answer = { ...payer, unlimited: true };
    wrap(<UsagePage />);
    expect(await screen.findByText("Suas avulsas ficam guardadas: o plano não gasta nenhuma.")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Comprar notas" })).toBeNull();
    expect(screen.queryByText("Entram quando uma cota acaba.")).toBeNull();
    expect(screen.getByRole("link", { name: "Mudar de plano" })).toBeTruthy();
  });

  it("offers no limit or creation to who does not own it", async () => {
    mocks.isOwner = false;
    wrap(<UsagePage />);
    await screen.findByRole("table");
    expect(screen.queryByRole("button", { name: /limite|Criar workspace/ })).toBeNull();
  });

  it("changes a limit, keeping what was typed when saving fails", async () => {
    wrap(<UsagePage />);
    await screen.findByRole("table");
    fireEvent.click(within(screen.getByRole("table")).getByRole("button", { name: "Mudar limite: Padaria Modelo" }));
    const box = within(screen.getByRole("dialog", { name: "Limite de notas: Padaria Modelo" }));
    expect(box.getByText("Já usou 40 notas neste mês.")).toBeTruthy();
    const field = box.getByLabelText("Limite por mês") as HTMLInputElement;
    expect(field.value).toBe("50");
    fireEvent.change(field, { target: { value: "80" } });
    mocks.fetch.mockImplementationOnce(async () => json({ csrfToken: "csrf" })).mockImplementationOnce(async () => json({ message: "x" }, 500));
    fireEvent.click(box.getByRole("button", { name: "Salvar limite" }));
    await waitFor(() => expect(box.getByRole("alert")).toBeTruthy());
    expect(field.value).toBe("80");
    fireEvent.change(field, { target: { value: "" } });
    fireEvent.click(box.getByRole("button", { name: "Salvar limite" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const [url, init] = patches().at(-1)!;
    expect(url).toMatch(/\/v1\/workspaces\/bakery$/);
    expect(JSON.parse(init.body)).toEqual({ monthlyLimit: null });
  });

  it("opens the limit dialog when the home screen sends the person there", async () => {
    window.history.replaceState(null, "", "/app/settings/usage?limit=bakery");
    wrap(<UsagePage />);
    expect(await screen.findByRole("dialog", { name: "Limite de notas: Padaria Modelo" })).toBeTruthy();
  });

  it("can try again after a failure", async () => {
    mocks.fetch.mockImplementationOnce(async () => json({ message: "x" }, 500));
    wrap(<UsagePage />);
    fireEvent.click(await screen.findByRole("button", { name: "Tentar novamente" }));
    expect(await screen.findByRole("table")).toBeTruthy();
  });

  it("leaves a self-hosted instance", () => {
    wrap(<UsagePage />, false);
    expect(mocks.replace).toHaveBeenCalledWith("/app/settings");
  });
});

describe("Uso in a shared workspace", () => {
  it("shows its own notes and who pays, and nothing about price, plan or others", async () => {
    answer = shared;
    wrap(<UsagePage />);
    expect(await screen.findByText("Notas deste mês")).toBeTruthy();
    expect(screen.getByText("de 50 usadas")).toBeTruthy();
    expect(screen.getByText(/Restam 10\. O limite renova em 5 de janeiro\./)).toBeTruthy();
    expect(screen.getByText(/para ter mais notas, fale com Maria Exemplo\./i)).toBeTruthy();
    expect(await screen.findByText("Nada neste mês.")).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual(["Tudo", "Usadas", "Devolvidas"]);
    expect(screen.queryByText("As notas dos outros workspaces estão na tabela acima.")).toBeNull();
    expect(document.body.textContent).not.toMatch(/R\$|Comprar|Compradas|Mudar de plano|Equipe|avulsas/);
  });

  it("survives an answer with values missing", async () => {
    answer = { role: "shared" };
    wrap(<UsagePage />);
    expect(await screen.findByText(/fale com quem cuida do plano/)).toBeTruthy();
  });
});

describe("settings tabs", () => {
  it("has Uso once the API knows about shared plans", () => {
    wrap(<SettingsTabs />);
    expect(screen.getByRole("link", { name: "Uso" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("link", { name: "Geral" }).getAttribute("aria-current")).toBeNull();
  });

  it.each([["an older API", undefined, true], ["a self-hosted instance", false, false]])("has no Uso with %s", (_, sharesPlan, billingEnabled) => {
    mocks.sharesPlan = sharesPlan;
    wrap(<SettingsTabs />, billingEnabled);
    expect(screen.queryByRole("link", { name: "Uso" })).toBeNull();
  });
});

describe("contract", () => {
  it.each([["GET", "workspaces/usage"], ["PATCH", "workspaces/abc"], ["PATCH", "workspaces/current"], ["POST", "workspaces/current/limit-request"], ["POST", "workspaces"], ["GET", "billing/usage/entries"]])("the proxy allows %s %s", (method, path) => {
    expect(proxyRoutes.some(([pattern, methods]) => pattern.test(path) && methods.includes(method))).toBe(true);
  });

  it("does not open other methods on a workspace", () => {
    expect(proxyRoutes.some(([pattern, methods]) => pattern.test("workspaces/abc") && methods.some((m) => m !== "PATCH"))).toBe(false);
  });

  it("reads the billing answer of a shared workspace, without the plan's figures", async () => {
    answer = { shared: true };
    expect((await billing.plan()).shared).toBe(true);
  });

  it("refuses a usage answer it cannot read", async () => {
    answer = {};
    await expect(workspaces.usage()).rejects.toBeInstanceOf(ApiError);
  });
});
