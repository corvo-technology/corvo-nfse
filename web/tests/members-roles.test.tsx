// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MembersPage from "@/app/(dashboard)/app/members/page";
import messages from "@/messages/en.json";

const mocks = vi.hoisted(() => ({ changeRole: vi.fn(), list: vi.fn() }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ session: { context: { authUserId: "me" } } }) }));
vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  members: { list: mocks.list, changeRole: mocks.changeRole, remove: vi.fn(), invite: vi.fn() },
  invitations: { list: vi.fn().mockResolvedValue([]) },
}));

const member = (id: string, name: string, role: string, isOwner = false) => ({ id, name, email: `${id}@example.com`, role, isOwner, createdAt: "2026-01-01T00:00:00Z" });

beforeEach(() => {
  mocks.list.mockResolvedValue({ items: [member("boss", "Boss", "admin", true), member("me", "Me", "admin"), member("ana", "Ana", "developer")], hasMore: false, nextCursor: null });
  mocks.changeRole.mockResolvedValue({ id: "ana", role: "viewer" });
});
afterEach(cleanup);

describe("team roles", () => {
  it("marks the owner and only offers a role change for other people", async () => {
    render(<NextIntlClientProvider locale="en" messages={messages}><MembersPage /></NextIntlClientProvider>);
    expect((await screen.findAllByText("Owner")).length).toBeGreaterThan(0);
    expect(screen.queryAllByRole("combobox", { name: "Role of Boss" })).toHaveLength(0);
    expect(screen.queryAllByRole("combobox", { name: "Role of Me" })).toHaveLength(0);
    expect(screen.queryAllByRole("button", { name: "Delete: Boss" })).toHaveLength(0);
    expect(screen.getAllByRole("combobox", { name: "Role of Ana" }).length).toBeGreaterThan(0);
  });

  it("changes a role only after confirming", async () => {
    render(<NextIntlClientProvider locale="en" messages={messages}><MembersPage /></NextIntlClientProvider>);
    const [select] = await screen.findAllByRole("combobox", { name: "Role of Ana" });
    fireEvent.change(select, { target: { value: "viewer" } });
    expect(mocks.changeRole).not.toHaveBeenCalled();
    const dialog = screen.getByRole("dialog");
    expect(dialog.textContent).toContain("Ana goes from Developer to View only.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Change role" }));
    await waitFor(() => expect(mocks.changeRole).toHaveBeenCalledWith("ana", "viewer"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});
