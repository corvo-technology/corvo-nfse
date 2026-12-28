// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UsageStatement } from "@/components/settings/usage-statement";
import type { UsageEntry } from "@/lib/usage-entries";
import messages from "@/messages/pt.json";

const mocks = vi.hoisted(() => ({ list: vi.fn(), environment: "live" }));
vi.mock("@/lib/api", () => ({ billing: { usageEntries: mocks.list } }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ fiscalEnvironment: mocks.environment }) }));

const entry = (over: Partial<UsageEntry>): UsageEntry => ({ id: "e", kind: "note", document: null, balance: "plan", unit: "note", quantity: -1, payment: null, created_at: "2026-12-28T17:32:00.000Z", ...over });
const note = (type: "nfse" | "nfe" | "nfce", number: string | null, customer: string | null, status = "authorized") => ({ type, id: `${type}-${number}`, number, customer_name: customer, status });
const examples: UsageEntry[] = [
  entry({ id: "1", document: note("nfse", "109", "Padaria Modelo") }),
  entry({ id: "2", kind: "returned", quantity: 1, document: note("nfse", null, "Clínica Teste", "rejected"), created_at: "2026-12-28T14:05:00.000Z" }),
  entry({ id: "3", document: note("nfce", "1204", null), created_at: "2026-12-27T21:02:00.000Z" }),
  entry({ id: "4", kind: "purchase", balance: "avulso", unit: "avulso", quantity: 12, payment: { method: "pix", amount_cents: 1188 }, created_at: "2026-12-22T12:15:00.000Z" }),
  entry({ id: "5", kind: "pack", balance: "avulso", unit: "avulso", document: note("nfe", "41", "Loja Amostra"), created_at: "2026-12-19T13:12:00.000Z" }),
  entry({ id: "6", kind: "other_workspace", balance: "pack" }),
  entry({ id: "7", kind: "courtesy", balance: "avulso", unit: "avulso", quantity: 3 }),
];
const page = (items: UsageEntry[], nextCursor: string | null = null) => ({ items, hasMore: nextCursor !== null, nextCursor });
const show = (props: { shared?: boolean; divided?: boolean } = {}) =>
  render(<NextIntlClientProvider locale="pt" messages={messages}><UsageStatement shared={false} divided={false} {...props} /></NextIntlClientProvider>);
const rows = async () => within(await screen.findByRole("table")).getAllByRole("row").slice(1);
const filter = (name: string) => screen.getByRole("button", { name });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-28T18:00:00.000Z"));
  mocks.environment = "live";
  mocks.list.mockReset().mockResolvedValue(page(examples));
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("usage statement", () => {
  it("says each line in words, with its date in São Paulo, balance and quantity", async () => {
    show();
    const text = (await rows()).map((row) => [...row.children].map((cell) => cell.textContent?.replace(/\u00a0/g, " ")));
    expect(text).toEqual([
      ["Hoje, 14:32", "Nota de serviço 109Padaria Modelo", "Cota do plano", "−1 nota1 nota usada"],
      ["Hoje, 11:05", "Nota de serviço recusadaClínica Teste. A nota voltou para você", "Cota do plano", "+1 nota1 nota devolvida"],
      ["Ontem, 18:02", "Cupom 1.204Venda no balcão", "Cota do plano", "−1 nota1 nota usada"],
      ["22/12, 09:15", "Compra de notas avulsasPix, R$ 11,88", "Avulsas", "+12 avulsas12 avulsas a mais"],
      ["19/12, 10:12", "Pacote de 10 NF-e ou cuponsAberto pela NF-e 41", "Avulsas", "−1 avulsa1 avulsa a menos"],
      ["Hoje, 14:32", "Nota de outro workspace", "Pacote de avulsas", "−1 nota1 nota usada"],
      ["Hoje, 14:32", "Notas de cortesia", "Avulsas", "+3 avulsas3 avulsas a mais"],
    ]);
    expect(screen.getByRole("columnheader", { name: "O que aconteceu" }).getAttribute("scope")).toBe("col");
    expect(screen.getByRole("list", { name: "Extrato de uso" }).children).toHaveLength(examples.length);
  });

  it("links a note only when it can be opened here", async () => {
    show();
    const [first] = await rows();
    expect(within(first).getByRole("link", { name: "Nota de serviço 109" }).getAttribute("href")).toBe("/app/invoices/nfse-109");
    cleanup();
    mocks.environment = "test";
    show();
    await rows();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("asks for the current month, then for the chosen month and filter", async () => {
    show();
    await rows();
    expect(mocks.list.mock.calls[0][0]).toEqual({ month: "2026-12", limit: 25 });
    expect(filter("Tudo").getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(filter("Devolvidas"));
    fireEvent.change(screen.getByRole("combobox", { name: "Mês" }), { target: { value: "2026-11" } });
    await waitFor(() => expect(mocks.list.mock.calls.at(-1)![0]).toEqual({ month: "2026-11", kind: "returned", limit: 25 }));
    expect(filter("Devolvidas").getAttribute("aria-pressed")).toBe("true");
    expect(filter("Tudo").getAttribute("aria-pressed")).toBe("false");
  });

  it("does not let a late answer replace a newer one", async () => {
    let late!: (value: unknown) => void;
    mocks.list.mockImplementationOnce(() => new Promise((resolve) => { late = resolve; })).mockResolvedValue(page([examples[3]]));
    show();
    expect(screen.getByRole("status", { name: "Carregando o extrato" })).toBeTruthy();
    fireEvent.click(filter("Compradas"));
    await rows();
    await act(async () => late(page([examples[0]])));
    expect(screen.queryByText("Padaria Modelo")).toBeNull();
    expect((await rows())).toHaveLength(1);
  });

  it("says when there is nothing, with and without a filter", async () => {
    mocks.list.mockResolvedValue(page([]));
    show();
    expect(await screen.findByText("Nada neste mês.")).toBeTruthy();
    fireEvent.click(filter("Usadas"));
    expect(await screen.findByText("Nada com este filtro neste mês.")).toBeTruthy();
  });

  it("can try again after a failure", async () => {
    mocks.list.mockRejectedValueOnce(new Error("x"));
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Tentar novamente" }));
    expect(await rows()).toHaveLength(examples.length);
  });

  it("adds the next page and keeps what is on screen when it fails", async () => {
    mocks.list.mockResolvedValueOnce(page([examples[0]], "c1")).mockRejectedValueOnce(new Error("x")).mockResolvedValue(page([examples[1]]));
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Ver mais" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Não foi possível carregar o extrato.");
    expect(await rows()).toHaveLength(1);
    fireEvent.click(filter("Tentar novamente"));
    await waitFor(async () => expect(await rows()).toHaveLength(2));
    expect(mocks.list.mock.calls.at(-1)![0]).toEqual({ month: "2026-12", limit: 25, cursor: "c1" });
    expect(screen.queryByRole("button", { name: "Ver mais" })).toBeNull();
  });

  it("offers no purchases inside a shared workspace and points a divided plan to the table above", async () => {
    show({ shared: true });
    await rows();
    expect(screen.queryByRole("button", { name: "Compradas" })).toBeNull();
    cleanup();
    show({ divided: true });
    expect(screen.getByText("As notas dos outros workspaces estão na tabela acima.")).toBeTruthy();
  });
});
