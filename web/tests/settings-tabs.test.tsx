// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SettingsLayout from "@/app/(dashboard)/app/settings/layout";
import GeneralPage from "@/app/(dashboard)/app/settings/page";
import WorkspacePage from "@/app/(dashboard)/app/settings/workspace/page";
import { CLOUD_DEFAULT_CONFIG } from "@/lib/deployment-config";
import { DeploymentConfigProvider } from "@/lib/deployment-config-context";
import { canOpenPath } from "@/lib/route-permissions";
import messages from "@/messages/pt.json";

const mocks = vi.hoisted(() => ({ pathname: "/app/settings", replace: vi.fn(), permissions: [] as string[], isOwner: true, scheduledAt: null as string | null }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: mocks.replace, push: vi.fn() }), usePathname: () => mocks.pathname }));
vi.mock("@/lib/auth", () => ({
  useAuth: () => ({
    can: (permission: string) => mocks.permissions.includes(permission),
    session: { activeTenantId: "w", availableTenants: [{ tenantId: "w", establishmentName: "Estúdio Exemplo", isOwner: mocks.isOwner, sharesPlan: false }] },
    tenantId: "w",
    profile: { email: "pessoa@example.com", name: "Pessoa Exemplo", weeklySummary: true },
    refreshSession: vi.fn(),
    renameWorkspace: vi.fn(),
  }),
}));
vi.mock("@/lib/use-office-mode", () => ({ useOfficeMode: () => ({ settings: { proxyModeAvailable: true, proxyMode: false, defaultDpsSeries: null, effectiveDefaultDpsSeries: "1" }, setSettings: vi.fn() }) }));
vi.mock("@/lib/deletion", () => ({
  deletion: { status: async () => ({ days: 30, workspace: { id: "w", confirmName: "Estúdio Exemplo", isOwner: mocks.isOwner, scheduledAt: mocks.scheduledAt, scope: null }, account: { scheduledAt: null, ownedWorkspaces: [] } }) },
}));
vi.mock("@/components/referrals/settings-terms-link", () => ({ ReferralSettingsTermsLink: () => null }));
vi.mock("@/components/ui/toast", () => ({ useToast: () => ({ error: vi.fn(), success: vi.fn() }) }));

const ADMIN = ["settings.manage", "billing.view"];
const wrap = (node: React.ReactNode, billingEnabled = true) => render(
  <DeploymentConfigProvider config={{ ...CLOUD_DEFAULT_CONFIG, billingEnabled }}>
    <NextIntlClientProvider locale="pt" messages={messages}>{node}</NextIntlClientProvider>
  </DeploymentConfigProvider>,
);
const tabs = () => screen.queryAllByRole("link").map((link) => [link.textContent, link.getAttribute("href")]);

beforeEach(() => {
  mocks.pathname = "/app/settings";
  mocks.permissions = ADMIN;
  mocks.isOwner = true;
  mocks.scheduledAt = null;
  mocks.replace.mockClear();
});
afterEach(cleanup);

describe("settings tabs", () => {
  it("shows four tabs in order under one title, marking the current one", () => {
    mocks.pathname = "/app/settings/workspace";
    wrap(<SettingsLayout>conteúdo</SettingsLayout>);
    expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual(["Configurações"]);
    expect(tabs()).toEqual([["Geral", "/app/settings"], ["Workspace", "/app/settings/workspace"], ["Uso", "/app/settings/usage"], ["Auditoria", "/app/settings/audit"]]);
    expect(screen.getByRole("link", { name: "Workspace" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("link", { name: "Geral" }).getAttribute("aria-current")).toBeNull();
    for (const link of screen.getAllByRole("link")) expect(link.className).toMatch(/min-h-11/);
  });

  it("hides what a member has nothing on", () => {
    mocks.permissions = ["billing.view"];
    mocks.isOwner = false;
    wrap(<SettingsLayout>conteúdo</SettingsLayout>);
    expect(tabs().map(([name]) => name)).toEqual(["Geral", "Uso"]);
  });

  it("has no Uso on a self-hosted instance", () => {
    wrap(<SettingsLayout>conteúdo</SettingsLayout>, false);
    expect(tabs().map(([name]) => name)).toEqual(["Geral", "Workspace", "Auditoria"]);
  });

  it("opens the workspace tab with the same permission as the general one", () => {
    expect(canOpenPath("/app/settings/workspace", (p) => p === "billing.view")).toBe(true);
    expect(canOpenPath("/app/settings/workspace", () => false)).toBe(false);
  });
});

describe("Geral", () => {
  it("has the person's data, the weekly summary and only the account's danger zone", async () => {
    wrap(<GeneralPage />);
    expect(screen.getByRole("heading", { name: "Seus dados" })).toBeTruthy();
    expect(screen.getByText("pessoa@example.com")).toBeTruthy();
    expect((screen.getByLabelText("Seu nome") as HTMLInputElement).value).toBe("Pessoa Exemplo");
    expect(screen.getByRole("heading", { name: "Resumo da semana por e-mail" })).toBeTruthy();
    expect(await screen.findByRole("button", { name: "Apagar conta" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Apagar workspace" })).toBeNull();
    expect(screen.queryByText("Cartão e recibos")).toBeNull();
  });

  it("has no weekly summary without billing", () => {
    wrap(<GeneralPage />, false);
    expect(screen.queryByRole("heading", { name: "Resumo da semana por e-mail" })).toBeNull();
  });
});

describe("Workspace", () => {
  it("has the name, the office mode and the workspace's danger zone", async () => {
    wrap(<WorkspacePage />);
    expect(screen.getByTestId("office-mode-card")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Salvar" })).toBeTruthy();
    expect(await screen.findByRole("button", { name: "Apagar workspace" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Apagar conta" })).toBeNull();
  });

  it("keeps the pending deletion and its way back for the owner", async () => {
    mocks.scheduledAt = "2027-01-20T12:00:00.000Z";
    wrap(<WorkspacePage />);
    expect(await screen.findByRole("button", { name: "Desfazer exclusão" })).toBeTruthy();
  });

  it("sends away who has nothing there", () => {
    mocks.permissions = ["billing.view"];
    mocks.isOwner = false;
    wrap(<WorkspacePage />);
    expect(mocks.replace).toHaveBeenCalledWith("/app/settings");
  });
});
