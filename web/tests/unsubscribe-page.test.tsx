// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import UnsubscribePage from "@/app/(dashboard)/unsubscribe/page";
import { ApiError } from "@/lib/api";
import messages from "@/messages/en.json";

const mocks = vi.hoisted(() => ({ unsubscribe: vi.fn(), token: "tok.sig" as string | null }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), useSearchParams: () => new URLSearchParams(mocks.token ? { token: mocks.token } : {}) }));
vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  auth: { unsubscribeWeekly: mocks.unsubscribe },
}));

const renderPage = () => render(<NextIntlClientProvider locale="en" messages={messages}><UnsubscribePage /></NextIntlClientProvider>);

beforeEach(() => { vi.clearAllMocks(); mocks.token = "tok.sig"; });
afterEach(cleanup);

describe("unsubscribe page", () => {
  it("turns the weekly summary off with the token from the link and confirms", async () => {
    mocks.unsubscribe.mockResolvedValue({ data: { weeklySummary: false } });
    renderPage();
    await screen.findByText(/no longer receive the weekly summary/);
    expect(mocks.unsubscribe).toHaveBeenCalledTimes(1);
    expect(mocks.unsubscribe).toHaveBeenCalledWith("tok.sig");
  });

  it("says the link is not valid, and lets the person try again", async () => {
    mocks.unsubscribe.mockRejectedValueOnce(new ApiError(404, "no", "UNSUBSCRIBE_LINK_INVALID"));
    renderPage();
    await screen.findByRole("alert");
    mocks.unsubscribe.mockResolvedValue({ data: { weeklySummary: false } });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText(/no longer receive the weekly summary/);
  });

  it("a link without a token never calls the API", async () => {
    mocks.token = null;
    renderPage();
    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    expect(mocks.unsubscribe).not.toHaveBeenCalled();
  });
});
