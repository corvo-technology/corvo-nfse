// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DeletionSection } from "@/components/settings/deletion-section";
import { ToastProvider } from "@/components/ui/toast";
import messages from "@/messages/en.json";

const mocks = vi.hoisted(() => ({ status: vi.fn(), sendCode: vi.fn(), confirm: vi.fn(), undo: vi.fn(), summary: vi.fn() }));
vi.mock("@/lib/deletion", () => ({ deletion: mocks }));
vi.mock("@/lib/deployment-config-context", () => ({ useBillingEnabled: () => true }));
vi.mock("@/lib/referrals", async (original) => ({ ...(await original<typeof import("@/lib/referrals")>()), referrals: { summary: mocks.summary } }));

const status = (over: { isOwner?: boolean; scheduledAt?: string | null } = {}) => ({
  days: 30,
  workspace: { id: "w", confirmName: "Acme", isOwner: over.isOwner ?? true, scheduledAt: over.scheduledAt ?? null, scope: over.scheduledAt ? "workspace" : null },
  account: { scheduledAt: null, ownedWorkspaces: ["Acme"] },
});
const show = () => render(<NextIntlClientProvider locale="en" messages={messages}><ToastProvider><DeletionSection /></ToastProvider></NextIntlClientProvider>);

beforeEach(() => {
  mocks.status.mockResolvedValue(status());
  mocks.sendCode.mockResolvedValue({ challengeId: "c1" });
  mocks.confirm.mockResolvedValue(status({ scheduledAt: "2027-01-21T12:00:00.000Z" }));
  mocks.undo.mockResolvedValue(status());
  mocks.summary.mockResolvedValue({ balance: { availableCents: 0, pendingCents: 0, paidCents: 0, paidCount: 0, hasOpenPayout: false } });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("deletion in settings", () => {
  it("offers the workspace only to its owner", async () => {
    mocks.status.mockResolvedValue(status({ isOwner: false }));
    show();
    expect(await screen.findByRole("button", { name: "Delete account" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Delete workspace" })).toBeNull();
  });

  it("asks for the name and the e-mailed code, then shows the date and the way back", async () => {
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Delete workspace" }));
    const submit = () => screen.getAllByRole("button", { name: "Delete workspace" }).at(-1) as HTMLButtonElement;
    fireEvent.change(screen.getByLabelText("Type Acme to confirm"), { target: { value: "Acme" } });
    expect(submit().disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Send code" }));
    await screen.findByText("We sent the code to your e-mail.");
    fireEvent.change(screen.getByLabelText("Code sent by e-mail"), { target: { value: "123456" } });
    fireEvent.click(submit());
    await waitFor(() => expect(mocks.confirm).toHaveBeenCalledWith("workspace", { name: "Acme", challengeId: "c1", code: "123456" }));
    fireEvent.click(await screen.findByRole("button", { name: "Undo deletion" }));
    await waitFor(() => expect(mocks.undo).toHaveBeenCalledWith("workspace"));
  });

  it.each([[0, false], [4_200, true]])("warns about the referral balance only when there is one (%i)", async (cents, warned) => {
    mocks.summary.mockResolvedValue({ balance: { availableCents: cents, pendingCents: 0, paidCents: 0, paidCount: 0, hasOpenPayout: false } });
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Delete account" }));
    await waitFor(() => expect(mocks.summary).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByText(/referral program/) !== null).toBe(warned));
  });
});
