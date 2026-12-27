// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";
import AdminRoadmapPage from "@/app/(dashboard)/app/admin/roadmap/page";
import type { PlatformRoadmapItem } from "@/lib/platform-admin";
import messages from "@/messages/en.json";

const mocks = vi.hoisted(() => ({ list: vi.fn(), update: vi.fn(), create: vi.fn(), remove: vi.fn() }));
vi.mock("@/lib/platform-admin", async (original) => ({
  ...(await original<typeof import("@/lib/platform-admin")>()),
  platformAdmin: { roadmapList: mocks.list, roadmapUpdate: mocks.update, roadmapCreate: mocks.create, roadmapRemove: mocks.remove },
}));

const t = messages.Admin.roadmap;
const label = (text: string) => new RegExp(text.replace(/[()]/g, "\\$&"));
const row = (over: Partial<PlatformRoadmapItem> & Pick<PlatformRoadmapItem, "id" | "status">): PlatformRoadmapItem => ({
  titlePt: `Titulo ${over.id}`, descriptionPt: `Descricao longa ${over.id}`, titleEn: null, descriptionEn: null,
  likes: 0, workspaces: 0, payingWorkspaces: 0, suggested: false, launchedAt: null, createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z", ...over,
});

const ITEMS = [
  row({ id: "q1", status: "pending", suggested: true }),
  row({ id: "a1", status: "planned", likes: 4, workspaces: 3, payingWorkspaces: 2 }),
  row({ id: "b1", status: "idea" }),
  row({ id: "d1", status: "declined" }),
];

function setup(items = ITEMS) {
  mocks.list.mockResolvedValue(items);
  return render(<NextIntlClientProvider locale="en" messages={messages}><AdminRoadmapPage /></NextIntlClientProvider>);
}
afterEach(() => { cleanup(); for (const m of Object.values(mocks)) m.mockReset(); vi.restoreAllMocks(); });

describe("AdminRoadmapPage", () => {
  it("shows the pending suggestions in the queue with approve and decline", async () => {
    setup();
    const queue = within(await screen.findByRole("region", { name: t.queueTitle }));
    expect(queue.getByText("Titulo q1")).toBeTruthy();
    expect(queue.getByRole("button", { name: t.approve })).toBeTruthy();
    expect(queue.getByRole("button", { name: t.decline })).toBeTruthy();
    expect(queue.queryByText("Titulo a1")).toBeNull();
  });

  it("lists every item with the likes, workspaces and paying columns", async () => {
    setup();
    await screen.findByRole("region", { name: t.listTitle });
    const table = within(screen.getByRole("table", { name: t.listTitle }));
    for (const header of [t.columns.title, t.columns.status, t.columns.likes, t.columns.workspaces, t.columns.paying, t.columns.actions]) {
      expect(table.getByRole("columnheader", { name: header })).toBeTruthy();
    }
    const line = table.getByText("Titulo a1").closest("tr")!;
    expect(within(line).getByText("4")).toBeTruthy();
    expect(within(line).getByText("3")).toBeTruthy();
    expect(within(line).getByText("2")).toBeTruthy();
  });

  it("disables delete when the item has likes, and enables it when it has none", async () => {
    setup();
    const table = within(await screen.findByRole("table", { name: t.listTitle }));
    const withLikes = table.getByText("Titulo a1").closest("tr")!;
    const without = table.getByText("Titulo b1").closest("tr")!;
    const blocked = within(withLikes).getByRole("button", { name: t.delete }) as HTMLButtonElement;
    expect(blocked.disabled).toBe(true);
    expect(blocked.title).toBe(t.deleteBlocked);
    expect((within(without).getByRole("button", { name: t.delete }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("filters by status", async () => {
    setup();
    const table0 = await screen.findByRole("table", { name: t.listTitle });
    expect(within(table0).getAllByRole("row").length).toBe(5);
    fireEvent.change(screen.getByLabelText(t.filterLabel), { target: { value: "declined" } });
    const table = screen.getByRole("table", { name: t.listTitle });
    expect(within(table).queryByText("Titulo a1")).toBeNull();
    expect(within(table).getByText("Titulo d1")).toBeTruthy();
  });

  it("approving opens the text for editing and saves it as an idea", async () => {
    setup();
    const queue = within(await screen.findByRole("region", { name: t.queueTitle }));
    mocks.update.mockResolvedValue(row({ id: "q1", status: "idea", titlePt: "Titulo ajustado" }));
    fireEvent.click(queue.getByRole("button", { name: t.approve }));
    const title = await screen.findByLabelText(label(t.form.titlePt));
    expect((title as HTMLInputElement).value).toBe("Titulo q1");
    fireEvent.change(title, { target: { value: "Titulo ajustado" } });
    fireEvent.click(screen.getByRole("button", { name: t.form.save }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1));
    expect(mocks.update).toHaveBeenCalledWith("q1", expect.objectContaining({ status: "idea", titlePt: "Titulo ajustado", titleEn: null }));
    await waitFor(() => expect(within(screen.getByRole("region", { name: t.queueTitle })).queryByText("Titulo q1")).toBeNull());
  });

  it("declining sends status declined without opening the form", async () => {
    setup();
    const queue = within(await screen.findByRole("region", { name: t.queueTitle }));
    mocks.update.mockResolvedValue(row({ id: "q1", status: "declined" }));
    fireEvent.click(queue.getByRole("button", { name: t.decline }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith("q1", { status: "declined" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("rejects a title that is too short before calling the API", async () => {
    setup();
    fireEvent.click(await screen.findByRole("button", { name: t.create }));
    fireEvent.change(await screen.findByLabelText(label(t.form.titlePt)), { target: { value: "ab" } });
    fireEvent.click(screen.getByRole("button", { name: t.form.save }));
    expect(await screen.findAllByText(t.form.titleInvalid)).not.toHaveLength(0);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("shows an empty queue message", async () => {
    setup([row({ id: "a1", status: "idea" })]);
    expect(await screen.findByText(t.queueEmpty)).toBeTruthy();
  });
});

describe("AdminRoadmapPage: archiving", () => {
  const launchedAt = "2026-11-01T00:00:00Z";

  it("offers archive on launched items and restore on archived ones that were launched", async () => {
    setup([row({ id: "l1", status: "launched", launchedAt }), row({ id: "z1", status: "archived", launchedAt }), row({ id: "z2", status: "archived" }), row({ id: "b1", status: "idea" })]);
    const table = within(await screen.findByRole("table", { name: t.listTitle }));
    const line = (title: string) => within(table.getByText(title).closest("tr")!);
    expect(line("Titulo l1").getByRole("button", { name: t.archive })).toBeTruthy();
    expect(line("Titulo l1").queryByRole("button", { name: t.restore })).toBeNull();
    expect(line("Titulo z1").getByRole("button", { name: t.restore })).toBeTruthy();
    expect((line("Titulo z1").getByRole("combobox") as HTMLSelectElement).value).toBe("archived");
    expect(line("Titulo z2").queryByRole("button", { name: t.restore })).toBeNull();
    expect(line("Titulo b1").queryByRole("button", { name: t.archive })).toBeNull();
  });

  it("archiving and restoring send only the status", async () => {
    setup([row({ id: "l1", status: "launched", launchedAt })]);
    const table = () => within(screen.getByRole("table", { name: t.listTitle }));
    await screen.findByRole("table", { name: t.listTitle });
    mocks.update.mockResolvedValueOnce(row({ id: "l1", status: "archived", launchedAt }));
    fireEvent.click(table().getByRole("button", { name: t.archive }));
    await waitFor(() => expect(mocks.update).toHaveBeenLastCalledWith("l1", { status: "archived" }));
    mocks.update.mockResolvedValueOnce(row({ id: "l1", status: "launched", launchedAt }));
    fireEvent.click(await waitFor(() => table().getByRole("button", { name: t.restore })));
    await waitFor(() => expect(mocks.update).toHaveBeenLastCalledWith("l1", { status: "launched" }));
  });
});
