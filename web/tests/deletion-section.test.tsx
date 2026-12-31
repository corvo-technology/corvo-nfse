// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DeletionSection } from "@/components/settings/deletion-section";
import { ToastProvider } from "@/components/ui/toast";
import messages from "@/messages/en.json";

const mocks = vi.hoisted(() => ({ status: vi.fn(), sendCode: vi.fn(), confirm: vi.fn(), undo: vi.fn(), summary: vi.fn() }));
const auth = vi.hoisted(() => ({ name: "Acme" }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ session: { activeTenantId: "w", availableTenants: [{ tenantId: "w", establishmentName: auth.name }] } }) }));
vi.mock("@/lib/deletion", () => ({ deletion: mocks }));
vi.mock("@/lib/deployment-config-context", () => ({ useBillingEnabled: () => true }));
vi.mock("@/lib/referrals", async (original) => ({ ...(await original<typeof import("@/lib/referrals")>()), referrals: { summary: mocks.summary } }));

const status = (over: { isOwner?: boolean; scheduledAt?: string | null; name?: string } = {}) => ({
  days: 30,
  workspace: { id: "w", confirmName: over.name ?? "Acme", isOwner: over.isOwner ?? true, scheduledAt: over.scheduledAt ?? null, scope: over.scheduledAt ? "workspace" : null },
  account: { scheduledAt: null, ownedWorkspaces: ["Acme"] },
});
const ui = () => <NextIntlClientProvider locale="en" messages={messages}><ToastProvider><DeletionSection target="workspace" /><DeletionSection target="account" /></ToastProvider></NextIntlClientProvider>;
const show = () => render(ui());
const openWorkspace = async () => fireEvent.click(await screen.findByRole("button", { name: "Delete workspace" }));
const submit = () => screen.getAllByRole("button", { name: "Delete workspace" }).at(-1) as HTMLButtonElement;
const nameField = () => screen.getByLabelText(/to confirm$/) as HTMLInputElement;
const codeField = () => screen.getByLabelText("Code sent by e-mail") as HTMLInputElement;
const type = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } });
/** The text each control points to with aria-describedby. */
const described = (control: HTMLElement) => (control.getAttribute("aria-describedby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent ?? "").join(" ");

beforeEach(() => {
  auth.name = "Acme";
  mocks.status.mockResolvedValue(status());
  mocks.sendCode.mockResolvedValue({ challengeId: "c1", resendAvailableAt: new Date(0).toISOString() });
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

  it.each([["account", "Delete account", "Delete workspace"], ["workspace", "Delete workspace", "Delete account"]] as const)("shows only the %s part when asked for it", async (target, shown, hidden) => {
    render(<NextIntlClientProvider locale="en" messages={messages}><ToastProvider><DeletionSection target={target} /></ToastProvider></NextIntlClientProvider>);
    expect(await screen.findByRole("button", { name: shown })).toBeTruthy();
    expect(screen.queryByRole("button", { name: hidden })).toBeNull();
  });

  it("asks for the name and the e-mailed code, then shows the date and the way back", async () => {
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Delete workspace" }));
    fireEvent.change(screen.getByLabelText("Type Acme to confirm"), { target: { value: "Acme" } });
    expect(submit().disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Send code" }));
    await screen.findByText(/We sent the code to your e-mail\./);
    fireEvent.change(screen.getByLabelText("Code sent by e-mail"), { target: { value: "123456" } });
    fireEvent.click(submit());
    await waitFor(() => expect(mocks.confirm).toHaveBeenCalledWith("workspace", { name: "Acme", challengeId: "c1", code: "123456" }));
    fireEvent.click(await screen.findByRole("button", { name: "Undo deletion" }));
    await waitFor(() => expect(mocks.undo).toHaveBeenCalledWith("workspace"));
  });

  it("says what is missing, next to the button and on the field", async () => {
    show();
    await openWorkspace();
    expect(screen.queryByText("The name does not match.")).toBeNull();
    expect(described(nameField())).toBe("Type the workspace name.");

    type(nameField(), "Acm");
    expect(described(nameField())).toBe("The name does not match.");
    expect(described(submit())).toBe("The name does not match.");

    type(nameField(), "Acme");
    expect(described(codeField())).toContain("Request the code by e-mail.");
    fireEvent.click(screen.getByRole("button", { name: "Send code" }));
    await screen.findByText(/only the last one works/);
    expect(described(codeField())).toContain("Type the 6 digits of the code.");
    expect(submit().disabled).toBe(true);

    type(codeField(), "123456");
    expect(submit().disabled).toBe(false);
    expect(submit().getAttribute("aria-describedby")).toBeNull();
  });

  it("accepts the name whatever the case and the extra spaces", async () => {
    mocks.status.mockResolvedValue(status({ name: "Acme Serviços" }));
    show();
    await openWorkspace();
    type(nameField(), "  acme   SERVIÇOS ");
    fireEvent.click(screen.getByRole("button", { name: "Send code" }));
    await screen.findByText(/only the last one works/);
    type(codeField(), "123456");
    fireEvent.click(submit());
    await waitFor(() => expect(mocks.confirm).toHaveBeenCalledWith("workspace", { name: "acme   SERVIÇOS", challengeId: "c1", code: "123456" }));
  });

  it("asks for the new name after a rename, without reloading the page", async () => {
    const view = show();
    await openWorkspace();
    type(nameField(), "Acme");
    fireEvent.click(screen.getByRole("button", { name: "Send code" }));
    await screen.findByText(/only the last one works/);
    type(codeField(), "123456");
    expect(submit().disabled).toBe(false);

    // What the settings screen does after PATCH /workspaces/current: the session brings the new name.
    mocks.status.mockResolvedValue(status({ name: "Acme Nova" }));
    auth.name = "Acme Nova";
    view.rerender(ui());

    expect(await screen.findByLabelText("Type Acme Nova to confirm")).toBeTruthy();
    expect(submit().disabled).toBe(true);
    type(nameField(), "Acme Nova");
    fireEvent.click(submit());
    await waitFor(() => expect(mocks.confirm).toHaveBeenCalledWith("workspace", { name: "Acme Nova", challengeId: "c1", code: "123456" }));
  });

  it("asks for the current state again when the dialog opens", async () => {
    show();
    await screen.findByRole("button", { name: "Delete workspace" });
    // Renamed elsewhere: this tab's session still has the old name.
    mocks.status.mockResolvedValue(status({ name: "Acme Nova" }));
    await openWorkspace();
    expect(await screen.findByLabelText("Type Acme Nova to confirm")).toBeTruthy();
  });

  it("counts down to the resend instead of running into the limit", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      mocks.sendCode.mockImplementation(async () => ({ challengeId: "c1", resendAvailableAt: new Date(Date.now() + 60_000).toISOString() }));
      show();
      await openWorkspace();
      fireEvent.click(screen.getByRole("button", { name: "Send code" }));
      const waiting = (await screen.findByRole("button", { name: /^Resend in \d+s$/ })) as HTMLButtonElement;
      expect(waiting.disabled).toBe(true);
      fireEvent.click(waiting);

      await act(() => vi.advanceTimersByTimeAsync(30_000));
      expect(waiting.textContent).toMatch(/^Resend in (29|30)s$/);

      // Closing and opening the dialog keeps the wait.
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      await openWorkspace();
      expect((screen.getByRole("button", { name: /^Resend in/ }) as HTMLButtonElement).disabled).toBe(true);
      expect(mocks.sendCode).toHaveBeenCalledTimes(1);

      await act(() => vi.advanceTimersByTimeAsync(31_000));
      const resend = screen.getByRole("button", { name: "Resend" }) as HTMLButtonElement;
      expect(resend.disabled).toBe(false);
      fireEvent.click(resend);
      await waitFor(() => expect(mocks.sendCode).toHaveBeenCalledTimes(2));
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([[0, false], [4_200, true]])("warns about the referral balance only when there is one (%i)", async (cents, warned) => {
    mocks.summary.mockResolvedValue({ balance: { availableCents: cents, pendingCents: 0, paidCents: 0, paidCount: 0, hasOpenPayout: false } });
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Delete account" }));
    await waitFor(() => expect(mocks.summary).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByText(/referral program/) !== null).toBe(warned));
  });
});
