// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";
import AdminImplementationsLayout from "@/app/(dashboard)/app/admin/implementations/layout";
import AdminImplementationsPage from "@/app/(dashboard)/app/admin/implementations/page";
import type { PlatformImplementationPage, PlatformImplementationRequest } from "@/lib/platform-admin";
import messages from "@/messages/en.json";

const mocks = vi.hoisted(() => ({ list: vi.fn(), setStatus: vi.fn(), remove: vi.fn(), config: vi.fn() }));
vi.mock("@/lib/platform-admin", async (original) => ({
  ...(await original<typeof import("@/lib/platform-admin")>()),
  platformAdmin: { implementationRequests: mocks.list, implementationSetStatus: mocks.setStatus, implementationRemove: mocks.remove },
}));
vi.mock("@/lib/deployment-config", () => ({ fetchDeploymentConfig: mocks.config }));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NOT_FOUND"); } }));

const t = messages.Admin.implementations;
const fill = (text: string, company: string) => text.replace("{company}", company);
const request = (id: string, over: Partial<PlatformImplementationRequest> = {}): PlatformImplementationRequest => ({
  id, createdAt: "2026-12-20T12:00:00Z", name: `Pessoa ${id}`, company: `Empresa ${id}`, email: `${id}@example.com`, whatsapp: null,
  issues: ["nfse"], volume: null, server: null, status: "new", statusChangedAt: "2026-12-20T12:00:00Z", ...over,
});
const page = (items: PlatformImplementationRequest[], over: Partial<PlatformImplementationPage> = {}): PlatformImplementationPage => ({
  items, hasMore: false, nextCursor: null, counts: { new: 2, talking: 1, won: 0, discarded: 0 }, ...over,
});
const TWO = [
  request("a", { whatsapp: "11987654321", issues: ["nfe", "nfce"], volume: "over_5000", server: "unknown" }),
  request("b"),
];

async function setup(first: PlatformImplementationPage | Error = page(TWO)) {
  if (first instanceof Error) mocks.list.mockRejectedValueOnce(first);
  else mocks.list.mockResolvedValue(first);
  await act(async () => { render(<NextIntlClientProvider locale="en" messages={messages}><AdminImplementationsPage /></NextIntlClientProvider>); });
}
const click = (element: HTMLElement) => act(async () => { fireEvent.click(element); });
const status = (company: string) => within(screen.getByRole("table")).getByRole("combobox", { name: fill(t.changeStatus, company) }) as HTMLSelectElement;
const change = (company: string, value: string) => act(async () => { fireEvent.change(status(company), { target: { value } }); });
const filter = (name: string) => screen.getByRole("button", { name: new RegExp(`^${name}`) });
const line = (company: string) => within(screen.getByRole("table")).getByText(company).closest("tr")!;

afterEach(() => { cleanup(); for (const mock of Object.values(mocks)) mock.mockReset(); });

describe("AdminImplementationsPage", () => {
  it("lists the requests with their contacts and answers", async () => {
    await setup();
    const row = within(line("Empresa a"));
    expect(row.getByText("Pessoa a")).toBeTruthy();
    expect(row.getByRole("link", { name: "a@example.com" }).getAttribute("href")).toBe("mailto:a@example.com");
    const whatsapp = row.getByRole("link", { name: "WhatsApp (11) 98765-4321" });
    expect(whatsapp.getAttribute("href")).toBe("https://wa.me/5511987654321");
    expect(whatsapp.getAttribute("target")).toBe("_blank");
    expect(whatsapp.getAttribute("rel")).toBe("noopener noreferrer");
    expect(row.getByText(`${t.issueOptions.nfe}, ${t.issueOptions.nfce}`)).toBeTruthy();
    expect(row.getByText(t.volumeOptions.over_5000)).toBeTruthy();
    expect(row.getByText(t.serverOptions.unknown)).toBeTruthy();
    expect(within(line("Empresa b")).getAllByText(t.notGiven)).toHaveLength(2);
  });

  it("shows what was typed as text, never as HTML, and cannot inject into the mail link", async () => {
    await setup(page([request("x", { company: "<img src=y onerror=alert(1)>", email: "a?bcc=c@example.com" })]));
    const table = screen.getByRole("table");
    expect(within(table).getByText("<img src=y onerror=alert(1)>")).toBeTruthy();
    expect(table.querySelector("img")).toBeNull();
    expect(within(table).getByRole("link", { name: "a?bcc=c@example.com" }).getAttribute("href")).toBe("mailto:a%3Fbcc%3Dc@example.com");
  });

  it("filters by status, with the count of each one", async () => {
    await setup();
    expect(filter(t.all).textContent).toBe(`${t.all}3`);
    expect(filter(t.statuses.talking).textContent).toBe(`${t.statuses.talking}1`);
    mocks.list.mockResolvedValue(page([request("c", { status: "talking" })]));
    await click(filter(t.statuses.talking));
    expect(mocks.list).toHaveBeenLastCalledWith({ status: "talking" }, expect.anything());
    expect(filter(t.statuses.talking).getAttribute("aria-pressed")).toBe("true");
    expect(line("Empresa c")).toBeTruthy();
  });

  it("changes the status in the row and updates the counts", async () => {
    mocks.setStatus.mockResolvedValue({});
    await setup();
    await change("Empresa a", "won");
    expect(mocks.setStatus).toHaveBeenCalledWith("a", "won");
    expect(status("Empresa a").value).toBe("won");
    expect(filter(t.statuses.won).textContent).toBe(`${t.statuses.won}1`);
    expect(filter(t.statuses.new).textContent).toBe(`${t.statuses.new}1`);
  });

  it("goes back to the previous status and says so when the change fails", async () => {
    mocks.setStatus.mockRejectedValue(new Error("offline"));
    await setup();
    await change("Empresa a", "discarded");
    expect(status("Empresa a").value).toBe("new");
    expect(screen.getByRole("alert").textContent).toContain(t.actionFailed);
    expect(filter(t.statuses.discarded).textContent).toBe(`${t.statuses.discarded}0`);
  });

  it("deletes only after the confirmation", async () => {
    mocks.remove.mockResolvedValue(undefined);
    await setup();
    const open = () => click(within(line("Empresa a")).getByRole("button", { name: fill(t.deleteLabel, "Empresa a") }));
    await open();
    const dialog = () => within(screen.getByRole("dialog", { name: t.deleteTitle }));
    expect(dialog().getByText(fill(t.deleteBody, "Empresa a"))).toBeTruthy();
    await click(dialog().getByRole("button", { name: messages.Common.cancel }));
    expect(mocks.remove).not.toHaveBeenCalled();
    await open();
    await click(dialog().getByRole("button", { name: t.deleteConfirm }));
    expect(mocks.remove).toHaveBeenCalledWith("a");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText("Empresa a")).toBeNull();
    expect(filter(t.all).textContent).toBe(`${t.all}2`);
  });

  it("keeps the row and shows the error in the dialog when the deletion fails", async () => {
    mocks.remove.mockRejectedValue(new Error("offline"));
    await setup();
    await click(within(line("Empresa a")).getByRole("button", { name: fill(t.deleteLabel, "Empresa a") }));
    await click(screen.getByRole("button", { name: t.deleteConfirm }));
    expect(within(screen.getByRole("dialog")).getByRole("alert").textContent).toContain(t.actionFailed);
    expect(screen.getAllByText("Empresa a").length).toBeGreaterThan(0);
  });

  it("loads the next page with the cursor", async () => {
    await setup(page([TWO[0]], { hasMore: true, nextCursor: "next" }));
    mocks.list.mockResolvedValue(page([TWO[1]]));
    await click(screen.getByRole("button", { name: messages.Admin.common.loadMore }));
    expect(mocks.list).toHaveBeenLastCalledWith({ status: undefined, cursor: "next" });
    expect(line("Empresa a")).toBeTruthy();
    expect(line("Empresa b")).toBeTruthy();
  });

  it("says when there is nothing", async () => {
    await setup(page([], { counts: { new: 0, talking: 0, won: 0, discarded: 0 } }));
    expect(screen.getByText(t.empty)).toBeTruthy();
  });

  it("shows the loading failure and tries again", async () => {
    mocks.list.mockResolvedValue(page(TWO));
    await setup(new Error("offline"));
    expect(screen.getByRole("alert").textContent).toContain(t.loadFailed);
    await click(screen.getByRole("button", { name: t.retry }));
    expect(line("Empresa a")).toBeTruthy();
  });
});

describe("AdminImplementationsLayout", () => {
  it("exists only in the cloud", async () => {
    mocks.config.mockResolvedValue({ deploymentMode: "self_hosted" });
    await expect(AdminImplementationsLayout({ children: "page" })).rejects.toThrow("NOT_FOUND");
    mocks.config.mockResolvedValue({ deploymentMode: "cloud" });
    await expect(AdminImplementationsLayout({ children: "page" })).resolves.toBe("page");
  });
});
