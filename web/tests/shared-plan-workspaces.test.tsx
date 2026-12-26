// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CreateWorkspaceDialog } from "@/components/dashboard/create-workspace-dialog";
import { WorkspaceSwitcher } from "@/components/dashboard/workspace-switcher";
import { parseLimit } from "@/components/workspaces/limit-field";
import { ApiError, type AvailableTenant } from "@/lib/api";
import { SharedPlanProvider } from "@/lib/shared-plan";
import messages from "@/messages/pt.json";

const mocks = vi.hoisted(() => ({ createWorkspace: vi.fn(), usage: vi.fn(), active: "studio", tenants: [] as AvailableTenant[] }));
vi.mock("@/lib/auth", () => ({
  useAuth: () => ({ session: { activeTenantId: mocks.active, availableTenants: mocks.tenants }, can: () => true, createWorkspace: mocks.createWorkspace }),
}));
vi.mock("@/lib/api", async (original) => {
  const api = await original<typeof import("@/lib/api")>();
  return { ...api, workspaces: { ...api.workspaces, usage: mocks.usage } };
});

const tenant = (tenantId: string, establishmentName: string, more: Partial<AvailableTenant> = {}): AvailableTenant =>
  ({ tenantId, establishmentName, membershipId: tenantId, role: "admin", isOwner: true, planActive: true, sharesPlan: false, payerTenantId: null, planName: "Equipe", ...more });
const studio = () => tenant("studio", "Estúdio Exemplo");
const bakery = () => tenant("bakery", "Padaria Modelo", { sharesPlan: true, payerTenantId: "studio", planActive: false });
const shop = () => tenant("shop", "Loja Amostra", { sharesPlan: true, payerTenantId: "studio", planActive: false });
const garage = () => tenant("garage", "Oficina Fictícia", { planName: "Solo" });
const payerUsage = {
  role: "payer" as const, planName: "Equipe", planSlug: "equipe", included: 250, used: 70, remaining: 180, avulsoBalance: 0, periodStart: "", periodEnd: "",
  workspaces: [
    { id: "studio", name: "Estúdio Exemplo", isPrincipal: true, used: 20, monthlyLimit: null, remaining: null },
    { id: "bakery", name: "Padaria Modelo", isPrincipal: false, used: 40, monthlyLimit: 50, remaining: 10 },
    { id: "shop", name: "Loja Amostra", isPrincipal: false, used: 10, monthlyLimit: null, remaining: null },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.active = "studio";
  mocks.tenants = [studio()];
  mocks.usage.mockResolvedValue(payerUsage);
  mocks.createWorkspace.mockResolvedValue(undefined);
});
afterEach(cleanup);

const wrap = (node: React.ReactNode, shared = false) => render(
  <NextIntlClientProvider locale="pt" messages={messages}><SharedPlanProvider value={shared}>{node}</SharedPlanProvider></NextIntlClientProvider>,
);
const dialog = (shared = false) => wrap(<CreateWorkspaceDialog onClose={() => undefined} />, shared);
const name = (value = "Padaria Modelo") => fireEvent.change(screen.getByLabelText("Nome do workspace"), { target: { value } });
const create = () => fireEvent.click(screen.getByRole("button", { name: "Criar workspace" }));

describe("create workspace: where the notes come from", () => {
  it("starts on the principal's plan, saying what is left, and sends no limit when empty", async () => {
    dialog();
    const group = screen.getByRole("group", { name: "De onde saem as notas" });
    expect((within(group).getByRole("radio", { name: "Do plano do Estúdio Exemplo" }) as HTMLInputElement).checked).toBe(true);
    expect(await screen.findByText("Uma fatura só. Restam 180 notas neste mês.")).toBeTruthy();
    expect(screen.getByText(/ficam separados dos outros workspaces/)).toBeTruthy();
    name();
    create();
    await waitFor(() => expect(mocks.createWorkspace).toHaveBeenCalledWith("Padaria Modelo", expect.any(String), { billing: "shared", monthlyLimit: null }));
  });

  it("refuses a broken limit, keeping what was typed, then sends the number", async () => {
    dialog();
    name();
    const limit = screen.getByLabelText("Limite por mês (opcional)") as HTMLInputElement;
    fireEvent.change(limit, { target: { value: "0" } });
    create();
    expect(screen.getByText(/Digite um número inteiro/)).toBeTruthy();
    expect(limit.value).toBe("0");
    expect(mocks.createWorkspace).not.toHaveBeenCalled();
    fireEvent.change(limit, { target: { value: "50" } });
    create();
    await waitFor(() => expect(mocks.createWorkspace).toHaveBeenCalledWith("Padaria Modelo", expect.any(String), { billing: "shared", monthlyLimit: 50 }));
  });

  it("creates with its own plan, without the limit field", async () => {
    dialog();
    fireEvent.click(screen.getByRole("radio", { name: "De um plano próprio" }));
    expect(screen.queryByLabelText("Limite por mês (opcional)")).toBeNull();
    name();
    create();
    await waitFor(() => expect(mocks.createWorkspace).toHaveBeenCalledWith("Padaria Modelo", expect.any(String), { billing: "own" }));
  });

  it("inside a shared workspace names its payer and shows no number", () => {
    mocks.tenants = [studio(), bakery()];
    mocks.active = "bakery";
    dialog(true);
    expect(screen.getByRole("radio", { name: "Do plano do Estúdio Exemplo" })).toBeTruthy();
    expect(screen.getByText("Uma fatura só.")).toBeTruthy();
    expect(mocks.usage).not.toHaveBeenCalled();
  });

  it.each([
    ["the API does not know the choice yet", () => [tenant("studio", "Estúdio Exemplo", { sharesPlan: undefined })]],
    ["the person does not own the principal", () => [tenant("studio", "Estúdio Exemplo", { isOwner: false })]],
    ["the principal has no plan", () => [tenant("studio", "Estúdio Exemplo", { planActive: false })]],
  ])("keeps today's dialog when %s", async (_, tenants) => {
    mocks.tenants = tenants();
    dialog();
    expect(screen.queryByRole("radio")).toBeNull();
    name();
    create();
    await waitFor(() => expect(mocks.createWorkspace).toHaveBeenCalledWith("Padaria Modelo", expect.any(String)));
    expect(mocks.createWorkspace.mock.calls[0]).toHaveLength(2);
  });

  it("offers no plans from inside a shared workspace", async () => {
    mocks.tenants = [tenant("bakery", "Padaria Modelo", { sharesPlan: true, isOwner: false })];
    mocks.active = "bakery";
    mocks.createWorkspace.mockRejectedValue(new ApiError(403, "no", "ERROR_WORKSPACE_PLAN_REQUIRED"));
    dialog(true);
    name();
    create();
    await screen.findByRole("alert");
    expect(screen.queryByRole("link", { name: "Ver planos" })).toBeNull();
  });

  it("reads a limit", () => {
    expect(parseLimit(" ")).toEqual({ ok: true, value: null });
    expect(parseLimit("40")).toEqual({ ok: true, value: 40 });
    for (const bad of ["0", "-1", "1,5", "abc", "1000001"]) expect(parseLimit(bad).ok).toBe(false);
  });
});

describe("workspace switcher groups", () => {
  const open = () => {
    wrap(<WorkspaceSwitcher onSwitch={() => undefined} />, mocks.tenants.find((t) => t.tenantId === mocks.active)?.sharesPlan === true);
    expect(mocks.usage).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /Workspace atual/ }));
  };

  it("groups by plan, with what is left of each", async () => {
    mocks.tenants = [studio(), bakery(), shop(), garage()];
    open();
    const plan = await screen.findByRole("list", { name: "Plano Equipe, 180 notas restantes" });
    expect(within(plan).getByText("Principal")).toBeTruthy();
    expect(within(plan).getByText("10 notas até o limite")).toBeTruthy();
    expect(within(plan).getByText("Sem limite")).toBeTruthy();
    const own = screen.getByRole("list", { name: "Com plano próprio" });
    expect(own.textContent).toContain("Oficina Fictícia");
    expect(own.textContent).toContain("Solo");
    expect(screen.getByRole("button", { name: "Criar workspace" })).toBeTruthy();
  });

  it("shows no plan name or total from inside a shared workspace", () => {
    mocks.tenants = [studio(), bakery(), garage()];
    mocks.active = "bakery";
    open();
    expect(screen.getByRole("list", { name: "Plano compartilhado" })).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/Equipe|Solo|restantes/);
    expect(mocks.usage).not.toHaveBeenCalled();
  });

  it("keeps the plain list for who owns none of them", () => {
    mocks.tenants = [tenant("studio", "Estúdio Exemplo", { isOwner: false, planName: null }), tenant("bakery", "Padaria Modelo", { isOwner: false, sharesPlan: true, planName: null })];
    open();
    expect(screen.getAllByRole("list")).toHaveLength(1);
    expect(screen.getByRole("list", { name: "Seus workspaces" })).toBeTruthy();
    expect(mocks.usage).not.toHaveBeenCalled();
  });
});
