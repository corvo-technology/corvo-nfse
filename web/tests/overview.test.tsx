// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OverviewPage from "@/app/(dashboard)/app/page";
import { billing, integrations, invoices, workspaces } from "@/lib/api";
import type { InvoiceOverview, OverviewPeriod } from "@/lib/api";
import messages from "@/messages/pt.json";
import { invoice } from "./fixtures";

const ALL = ["nfse.invoices.view", "nfse.invoices.issue", "billing.view", "billing.payments.view", "integrations.view"];
const auth = vi.hoisted(() => ({ tenantId: "tenant-a", fiscalEnvironment: "test", permissions: [] as string[], session: undefined as unknown }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ ...auth, can: (permission: string) => auth.permissions.includes(permission) }) }));
vi.mock("@/lib/api", () => ({ workspaces: { usage: vi.fn() }, invoices: { overview: vi.fn(), hasAny: vi.fn() }, billing: { plan: vi.fn() }, integrations: { pending: vi.fn() }, companies: { list: vi.fn() }, certificates: { list: vi.fn() } }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));

type Note = InvoiceOverview["recentInvoices"][number];
const note = (over: Partial<Note> = {}): Note => ({ ...invoice, id: "n1", status: "authorized", customerName: "Clínica Teste", serviceDescription: "Consultoria", nfseNumber: 109, lastErrorCode: null, lastErrorMessage: null, ...over }) as Note;
const rejected = (id: string, name = "Clínica Teste") => note({ id, customerName: name, status: "rejected", nfseNumber: null, lastErrorCode: "E0310", lastErrorMessage: "E0310 - O município não aceita o código de serviço escolhido." });

const overview = (period: OverviewPeriod, over: Partial<InvoiceOverview> = {}, counts: number[] = []): InvoiceOverview => {
  const length = period === "7d" ? 7 : 30;
  const dailyActivity = Array.from({ length }, (_, i) => ({ date: new Date(Date.UTC(2026, 11, 23 - length + 1 + i)).toISOString().slice(0, 10), count: counts[i] ?? 0 }));
  return { period, from: dailyActivity[0].date, to: "2026-12-23", timezone: "America/Sao_Paulo", counts: { authorized: 0, rejected: 0, processing: 0 }, dailyActivity, recentInvoices: [note()], ...over };
};
const plan = (usage: Record<string, unknown> = {}, subscription: Record<string, unknown> = {}) =>
  ({ subscription: { blocked: false, cancelAtPeriodEnd: false, ...subscription }, usage: { creditsUsed: 4, monthlyAllowance: 500, creditsRemaining: 496, avulsoBalance: 0, periodEnd: "2027-01-20T12:00:00Z", ...usage } }) as Awaited<ReturnType<typeof billing.plan>>;
const low = () => plan({ creditsUsed: 412, creditsRemaining: 88 });

const wrap = () => <NextIntlClientProvider locale="pt" messages={messages}><OverviewPage /></NextIntlClientProvider>;
const renderPage = () => render(wrap());
const data = (over: Partial<InvoiceOverview> = {}, counts: number[] = []) => vi.mocked(invoices.overview).mockImplementation(async (period) => overview(period!, over, counts));
const attention = () => screen.queryByRole("region", { name: "Precisa de você" });
const total = () => screen.getByTestId("authorized-total").textContent;
const loaded = () => screen.findByTestId("authorized-total");

afterEach(cleanup);
beforeEach(() => {
  auth.tenantId = "tenant-a"; auth.fiscalEnvironment = "test"; auth.permissions = [...ALL]; auth.session = undefined;
  vi.mocked(workspaces.usage).mockReset();
  vi.mocked(invoices.overview).mockReset();
  data({}, [0, 2, 0, 1, 3, 0, 1]);
  vi.mocked(invoices.hasAny).mockReset().mockResolvedValue(true);
  vi.mocked(billing.plan).mockReset().mockResolvedValue(plan());
  vi.mocked(integrations.pending).mockReset().mockResolvedValue([]);
});

describe("Precisa de você", () => {
  it("is not there when nothing needs the person", async () => {
    renderPage();
    await loaded();
    expect(attention()).toBeNull();
  });

  it("says which note was rejected and why, with one button and no error code", async () => {
    data({ recentInvoices: [rejected("r1")] });
    renderPage();
    await loaded();
    const card = within(attention()!);
    expect(card.getByText("A nota para Clínica Teste foi rejeitada")).toBeTruthy();
    expect(card.getByText(/não aceita o código de serviço/)).toBeTruthy();
    expect(card.queryByText(/E0310/)).toBeNull();
    const links = card.getAllByRole("link");
    expect(links).toHaveLength(1);
    expect(links[0].getAttribute("href")).toBe("/app/invoices/r1");
    expect(links[0].textContent).toBe("Corrigir");
  });

  it("only offers to open the note to who cannot issue", async () => {
    auth.permissions = ["nfse.invoices.view"];
    data({ recentInvoices: [rejected("r1")] });
    renderPage();
    await loaded();
    expect(within(attention()!).getByRole("link").textContent).toBe("Ver nota");
  });

  it("does not lose the rejected notes that are not among the last five", async () => {
    data({ counts: { authorized: 0, rejected: 3, processing: 0 }, recentInvoices: [rejected("r1")] });
    renderPage();
    await loaded();
    expect(within(attention()!).getByText("Mais 2 notas rejeitadas neste período")).toBeTruthy();
    expect(within(attention()!).getByRole("link", { name: "Ver notas" }).getAttribute("href")).toBe("/app/invoices");
  });

  it("warns that the plan is running out", async () => {
    vi.mocked(billing.plan).mockResolvedValue(low());
    renderPage();
    expect(await screen.findByText("Restam 88 das 500 notas do plano")).toBeTruthy();
    expect(screen.getByText("O plano renova em 20 de janeiro.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Comprar notas" }).getAttribute("href")).toBe("/app/billing");
  });

  it.each([
    ["without the billing payments permission", () => { auth.permissions = ALL.filter((p) => p !== "billing.payments.view"); vi.mocked(billing.plan).mockResolvedValue(low()); }],
    ["with avulso notes left", () => vi.mocked(billing.plan).mockResolvedValue(plan({ creditsUsed: 412, creditsRemaining: 88, avulsoBalance: 1 }))],
  ])("does not warn about the plan %s", async (_name, arrange) => {
    arrange();
    renderPage();
    await loaded();
    await waitFor(() => expect(billing.plan).toHaveBeenCalled());
    expect(attention()).toBeNull();
  });

  it("brings the waiting sales into the same card", async () => {
    vi.mocked(integrations.pending).mockResolvedValue([{}, {}] as Awaited<ReturnType<typeof integrations.pending>>);
    renderPage();
    const link = await screen.findByRole("link", { name: "Ver vendas" });
    expect(link.getAttribute("href")).toBe("/app/invoices?filter=sales");
    expect(attention()!.contains(link)).toBe(true);
  });

  it("shows three rows and the rest behind \"Ver todas\"", async () => {
    data({ recentInvoices: [rejected("r1", "A"), rejected("r2", "B"), rejected("r3", "C")] });
    vi.mocked(billing.plan).mockResolvedValue(low());
    renderPage();
    const more = await within(await screen.findByRole("region", { name: "Precisa de você" })).findByRole("button", { name: "Ver todas" });
    expect(within(attention()!).getAllByRole("listitem")).toHaveLength(3);
    fireEvent.click(more);
    expect(within(attention()!).getAllByRole("listitem")).toHaveLength(4);
  });
});

describe("Notas autorizadas", () => {
  it("draws seven days with numbers, today and a flat mark for empty days", async () => {
    data({ counts: { authorized: 7, rejected: 0, processing: 1 } }, [0, 2, 0, 1, 3, 0, 1]);
    renderPage();
    await loaded();
    expect(total()).toBe("7");
    expect(screen.getByText("e 1 na fila")).toBeTruthy();
    const bars = screen.getAllByTestId("bar");
    expect(bars).toHaveLength(7);
    expect(bars[0].style.height).toBe("3px");
    expect(bars[4].style.height).toBe("96px");
    expect(bars[6].className).toContain("bg-accent");
    expect(bars[4].className).toContain("bg-[#2d6a55]");
    const axis = screen.getAllByTestId("axis").map((node) => node.textContent);
    expect(axis).toHaveLength(7);
    expect(axis[0]).toBe("qui");
    expect(axis[6]).toBe("hoje");
    expect(screen.getByRole("img").getAttribute("aria-label")).toContain("7 no total. 17 de dez.: 0.");
  });

  it("joins queued and rejected under the number", async () => {
    data({ counts: { authorized: 0, rejected: 2, processing: 1 } });
    renderPage();
    await loaded();
    expect(screen.getByText("e 1 na fila e 2 rejeitadas")).toBeTruthy();
  });

  it("draws thirty thin bars with only three dates", async () => {
    renderPage();
    await loaded();
    fireEvent.click(screen.getByRole("button", { name: "30 dias" }));
    await waitFor(() => expect(screen.getAllByTestId("bar")).toHaveLength(30));
    expect(invoices.overview).toHaveBeenLastCalledWith("30d", expect.any(AbortSignal));
    expect(screen.getAllByTestId("axis")).toHaveLength(3);
    expect(screen.getByRole("button", { name: "30 dias" }).getAttribute("aria-pressed")).toBe("true");
    expect(billing.plan).toHaveBeenCalledTimes(1);
  });
});

describe("Últimas notas", () => {
  it("lists five notes, repeating the ones that went out and fixing the rejected", async () => {
    data({ recentInvoices: [rejected("r1", "Rejeitado"), ...Array.from({ length: 5 }, (_, i) => note({ id: `a${i}`, customerName: `Cliente ${i}` }))] });
    renderPage();
    await loaded();
    const table = within(screen.getByRole("table"));
    expect(table.getAllByRole("row")).toHaveLength(6);
    expect(table.getByRole("link", { name: "Corrigir a nota de Rejeitado" }).getAttribute("href")).toBe("/app/invoices/r1");
    expect(table.getByRole("link", { name: "Repetir a nota de Cliente 0" }).getAttribute("href")).toBe("/app/invoices/new?from=a0");
    expect(table.getAllByText("nº 109")).toHaveLength(4);
    expect(screen.queryByText("Cliente 4")).toBeNull();
  });

  it("repeats an NF-e in its own form, only for who issues NF-e", async () => {
    data({ recentInvoices: [note({ id: "g1", type: "nfe" })] });
    renderPage();
    await loaded();
    expect(screen.queryByRole("link", { name: /Repetir/ })).toBeNull();
    cleanup();
    auth.permissions = [...ALL, "nfe.documents.issue"];
    renderPage();
    await loaded();
    expect(screen.getByRole("link", { name: /Repetir/ }).getAttribute("href")).toBe("/app/nfe/new?from=g1");
  });
});

describe("states and permissions", () => {
  it("has one filled green button: Nova nota", async () => {
    data({ recentInvoices: [rejected("r1")] });
    const { container } = renderPage();
    await loaded();
    expect(container.querySelectorAll(".btn-accent")).toHaveLength(1);
    expect(screen.getByRole("link", { name: "Nova nota" }).getAttribute("href")).toBe("/app/invoices/new");
  });

  it("neither asks for nor shows notes without the permission", async () => {
    auth.permissions = ["billing.view"];
    renderPage();
    await screen.findByRole("heading", { name: "Início" });
    expect(invoices.overview).not.toHaveBeenCalled();
    expect(screen.queryByText("Notas autorizadas")).toBeNull();
    expect(screen.queryByText("Últimas notas")).toBeNull();
    expect(screen.queryByRole("link", { name: "Nova nota" })).toBeNull();
  });

  it("does not read the plan without the billing permission", async () => {
    auth.permissions = ["nfse.invoices.view"];
    renderPage();
    await loaded();
    expect(billing.plan).not.toHaveBeenCalled();
  });

  it("says when the notes could not load", async () => {
    vi.mocked(invoices.overview).mockRejectedValue(new Error("500"));
    renderPage();
    expect((await screen.findByRole("alert")).textContent).toContain("Não foi possível carregar os dados.");
    expect(screen.getAllByText("Indisponível")).toHaveLength(2);
  });

  it("retries the plan once and then offers a button", async () => {
    vi.mocked(billing.plan).mockRejectedValue(new Error("500"));
    renderPage();
    await screen.findByRole("alert", {}, { timeout: 3000 });
    expect(billing.plan).toHaveBeenCalledTimes(2);
    vi.mocked(billing.plan).mockResolvedValue(low());
    fireEvent.click(screen.getByRole("button", { name: "Tentar novamente" }));
    await screen.findByText("Restam 88 das 500 notas do plano");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("reloads for a new tenant or environment and ignores a late answer", async () => {
    let resolveOld!: (result: InvoiceOverview) => void;
    vi.mocked(invoices.overview).mockImplementationOnce(() => new Promise((resolve) => { resolveOld = resolve; }));
    const page = renderPage();
    auth.fiscalEnvironment = "live";
    page.rerender(wrap());
    await loaded();
    resolveOld(overview("7d", {}, [777]));
    expect(vi.mocked(invoices.overview).mock.calls[0][1]!.aborted).toBe(true);
    expect(total()).toBe("7");
    auth.tenantId = "tenant-b";
    page.rerender(wrap());
    await waitFor(() => expect(invoices.overview).toHaveBeenCalledTimes(3));
  });
});

describe("limit of a workspace on this one's plan", () => {
  const row = (id: string, used: number, monthlyLimit: number | null) => ({ id, name: id, isPrincipal: false, used, monthlyLimit, remaining: null });

  it("warns from 80% on, with the way to change it", async () => {
    auth.session = { activeTenantId: "tenant-a", availableTenants: [{ tenantId: "tenant-b", sharesPlan: true, payerTenantId: "tenant-a" }] };
    vi.mocked(workspaces.usage).mockResolvedValue({ role: "payer", workspaces: [row("Padaria Modelo", 40, 50), row("Loja Amostra", 39, 50), row("Oficina Fictícia", 90, null)] } as unknown as Awaited<ReturnType<typeof workspaces.usage>>);
    renderPage();
    expect(await screen.findByText("Padaria Modelo já usou 40 das 50 notas.")).toBeTruthy();
    expect(screen.queryByText(/Loja Amostra|Oficina Fictícia/)).toBeNull();
    expect(screen.getByRole("link", { name: "Mudar limite: Padaria Modelo" }).getAttribute("href")).toBe("/app/settings/usage?limit=Padaria%20Modelo");
  });

  it("reads no usage without a workspace on this plan", async () => {
    renderPage();
    await loaded();
    expect(workspaces.usage).not.toHaveBeenCalled();
  });
});
