// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DashboardLayout from "@/app/(dashboard)/app/layout";
import messages from "@/messages/en.json";

const mocks = vi.hoisted(() => ({ tenantId: "t1", pathname: "/app/invoices", replace: vi.fn() }));
vi.mock("next/navigation", () => {
  const router = { replace: mocks.replace };
  return { usePathname: () => mocks.pathname, useRouter: () => router };
});
vi.mock("@/lib/auth", () => ({
  useAuth: () => ({ isAuthenticated: true, isLoading: false, status: "authenticated", tenantId: mocks.tenantId, can: () => true, refreshSession: vi.fn(), fiscalEnvironment: "test" }),
}));
vi.mock("@/lib/use-complete-registration", () => ({ useCompleteRegistration: () => {} }));
vi.mock("@/components/dashboard/sidebar", () => ({ Sidebar: () => null }));
vi.mock("@/components/dashboard/topbar", () => ({ Topbar: () => null }));
vi.mock("@/components/profile/name-prompt", () => ({ ProfileNamePrompt: () => null }));
vi.mock("@/components/dashboard/portal-status-banner", () => ({ PortalStatusBanner: () => null }));

const page = () => <NextIntlClientProvider locale="en" messages={messages}><DashboardLayout><p>records of the page</p></DashboardLayout></NextIntlClientProvider>;

beforeEach(() => { vi.clearAllMocks(); mocks.tenantId = "t1"; mocks.pathname = "/app/invoices"; window.history.replaceState(null, "", "/app/invoices?filter=rejected"); });
afterEach(cleanup);

describe("changing workspace", () => {
  it("drops the filters of a list page and shows it again", async () => {
    const view = render(page());
    mocks.tenantId = "t2";
    view.rerender(page());
    await waitFor(() => expect(window.location.search).toBe(""));
    expect(window.location.pathname).toBe("/app/invoices");
    expect(screen.getByText("records of the page")).toBeTruthy();
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it("takes a record page back to its list", async () => {
    mocks.pathname = "/app/invoices/123";
    window.history.replaceState(null, "", mocks.pathname);
    const view = render(page());
    mocks.tenantId = "t2";
    view.rerender(page());
    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith("/app/invoices"));
    expect(screen.queryByText("records of the page")).toBeNull();
  });
});
