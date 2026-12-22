// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WorkspaceSwitcher } from "@/components/dashboard/workspace-switcher";
import { ApiError } from "@/lib/api";
import { newCreationKey, sectionRoot, workspaceLabel } from "@/lib/workspaces";
import messages from "@/messages/en.json";

const mocks = vi.hoisted(() => ({ createWorkspace: vi.fn(), can: vi.fn(), tenants: [] as Array<{ tenantId: string; establishmentName: string; membershipId: string; role: string }> }));
vi.mock("@/lib/auth", () => ({
  useAuth: () => ({ session: { activeTenantId: "aaaa-1", availableTenants: mocks.tenants }, can: mocks.can, createWorkspace: mocks.createWorkspace }),
}));

const tenant = (tenantId: string, establishmentName: string) => ({ tenantId, establishmentName, membershipId: tenantId, role: "admin" });
const onSwitch = vi.fn();
const show = () => render(<NextIntlClientProvider locale="en" messages={messages}><WorkspaceSwitcher onSwitch={onSwitch} /></NextIntlClientProvider>);
const trigger = () => screen.getByRole("button", { name: /Current workspace/ });
const open = () => fireEvent.click(trigger());

beforeEach(() => {
  vi.clearAllMocks();
  mocks.can.mockReturnValue(true);
  mocks.tenants = [tenant("aaaa-1", "Bakery"), tenant("bbbb-2", "Studio")];
});
afterEach(cleanup);

describe("WorkspaceSwitcher", () => {
  it("is there with a single workspace, showing its name", () => {
    mocks.tenants = [tenant("aaaa-1", "Bakery")];
    show();
    expect(trigger().textContent).toContain("Bakery");
    open();
    expect(screen.getByRole("button", { name: "Create workspace" })).toBeTruthy();
  });

  it("switches to another one, and Escape closes returning the focus", () => {
    show();
    open();
    expect(document.activeElement?.textContent).toContain("Bakery");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("list")).toBeNull();
    expect(document.activeElement).toBe(trigger());
    open();
    fireEvent.click(screen.getByRole("button", { name: "Studio" }));
    expect(onSwitch).toHaveBeenCalledWith("bbbb-2");
  });

  it("offers renaming only to who may change the settings", () => {
    mocks.can.mockReturnValue(false);
    show();
    open();
    expect(screen.queryByRole("link", { name: "Rename workspace" })).toBeNull();
  });

  it("creates with the typed name and one key, also on a double submit", async () => {
    let finish = () => {};
    mocks.createWorkspace.mockReturnValue(new Promise<void>((resolve) => { finish = resolve; }));
    show();
    open();
    fireEvent.click(screen.getByRole("button", { name: "Create workspace" }));
    fireEvent.change(screen.getByLabelText("Workspace name"), { target: { value: "  Second shop " } });
    const form = screen.getByLabelText("Workspace name").closest("form")!;
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(mocks.createWorkspace).toHaveBeenCalledTimes(1);
    expect(mocks.createWorkspace).toHaveBeenCalledWith("Second shop", expect.stringMatching(/^[0-9a-f]{32}$/));
    finish();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("says whose each one is and whether an owned one has an active plan", () => {
    mocks.tenants = [
      { ...tenant("aaaa-1", "Bakery"), isOwner: true, planActive: true },
      { ...tenant("bbbb-2", "Studio"), isOwner: true, planActive: false },
      { ...tenant("cccc-3", "Client"), role: "developer", isOwner: false, planActive: null },
    ] as typeof mocks.tenants;
    show();
    open();
    expect(screen.getByText("You own it · Active plan")).toBeTruthy();
    expect(screen.getByText("You own it · No plan")).toBeTruthy();
    expect(screen.getByText(`Guest · ${messages.Members.roles.developer.label}`)).toBeTruthy();
  });

  it("says in the new workspace window that it has its own plan", () => {
    show();
    open();
    fireEvent.click(screen.getByRole("button", { name: "Create workspace" }));
    expect(screen.getByText(/subscribe to a plan or buy loose invoices/)).toBeTruthy();
  });

  it("explains that an active paid plan is needed and offers the plans", async () => {
    mocks.createWorkspace.mockRejectedValue(new ApiError(403, "no plan", "ERROR_WORKSPACE_PLAN_REQUIRED"));
    show();
    open();
    fireEvent.click(screen.getByRole("button", { name: "Create workspace" }));
    fireEvent.change(screen.getByLabelText("Workspace name"), { target: { value: "Second shop" } });
    fireEvent.submit(screen.getByLabelText("Workspace name").closest("form")!);
    const plans = await screen.findByRole("link", { name: "See plans" });
    expect(plans.getAttribute("href")).toBe("/app/billing");
    expect(screen.getByRole("alert").textContent).toContain("active paid plan");
  });
});

describe("workspace helpers", () => {
  it("names the unnamed, telling several apart", () => {
    const one = [tenant("aaaa-1", "")];
    expect(workspaceLabel(one[0], one, "My workspace")).toBe("My workspace");
    const two = [tenant("aaaa-1", ""), tenant("bbbb-2", "")];
    expect(workspaceLabel(two[1], two, "My workspace")).toBe("My workspace (bbbb)");
  });

  it("finds the list a page belongs to", () => {
    expect(sectionRoot("/app/invoices/123")).toBe("/app/invoices");
    expect(sectionRoot("/app/invoices")).toBe("/app/invoices");
    expect(sectionRoot("/app")).toBe("/app");
  });

  it("makes a different key each time", () => {
    expect(newCreationKey()).not.toBe(newCreationKey());
  });
});
