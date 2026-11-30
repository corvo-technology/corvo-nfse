// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WeeklySummaryToggle } from "@/components/profile/weekly-summary-toggle";
import messages from "@/messages/en.json";

const mocks = vi.hoisted(() => ({ set: vi.fn(), refresh: vi.fn(), error: vi.fn() }));
vi.mock("@/lib/api", async (original) => ({ ...(await original<typeof import("@/lib/api")>()), auth: { setWeeklySummary: mocks.set } }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ refreshSession: mocks.refresh }) }));
vi.mock("@/components/ui/toast", () => ({ useToast: () => ({ error: mocks.error }) }));

const renderToggle = (initial: boolean) => render(<NextIntlClientProvider locale="en" messages={messages}><WeeklySummaryToggle initial={initial} /></NextIntlClientProvider>);

beforeEach(() => { vi.clearAllMocks(); mocks.refresh.mockResolvedValue(undefined); });
afterEach(cleanup);

describe("weekly summary toggle", () => {
  it("starts on and saves the choice when turned off", async () => {
    mocks.set.mockResolvedValue({ weeklySummary: false });
    renderToggle(true);
    const toggle = screen.getByRole("switch", { name: "Receive the weekly summary by e-mail" });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(toggle);
    await waitFor(() => expect(mocks.set).toHaveBeenCalledWith(false));
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalled());
    expect(toggle.getAttribute("aria-checked")).toBe("false");
  });

  it("goes back and tells the person when saving fails", async () => {
    mocks.set.mockRejectedValue(new Error("down"));
    renderToggle(true);
    const toggle = screen.getByRole("switch");
    fireEvent.click(toggle);
    await waitFor(() => expect(mocks.error).toHaveBeenCalled());
    expect(toggle.getAttribute("aria-checked")).toBe("true");
  });
});
