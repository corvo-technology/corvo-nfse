// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import UnsubscribePage from "@/app/(dashboard)/unsubscribe/page";
import { ApiError } from "@/lib/api";
import messages from "@/messages/en.json";

const mocks = vi.hoisted(() => ({ unsubscribe: vi.fn(), resubscribe: vi.fn(), token: "tok.sig" as string | null }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), useSearchParams: () => new URLSearchParams(mocks.token ? { token: mocks.token } : {}) }));
vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  auth: { unsubscribeWeekly: mocks.unsubscribe, resubscribeWeekly: mocks.resubscribe },
}));

const renderPage = () => render(<NextIntlClientProvider locale="en" messages={messages}><UnsubscribePage /></NextIntlClientProvider>);
const confirm = () => screen.getByRole("button", { name: "Confirm: stop receiving the weekly summary" });

beforeEach(() => { vi.clearAllMocks(); mocks.token = "tok.sig"; });
afterEach(cleanup);

describe("unsubscribe page", () => {
  it("changes nothing on load: a scanner opening the link does not unsubscribe anyone", async () => {
    renderPage();
    await screen.findByText(/Stop receiving the weekly summary e-mail\?/);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(mocks.unsubscribe).not.toHaveBeenCalled();
    expect(mocks.resubscribe).not.toHaveBeenCalled();
  });

  it("turns the summary off only when the button is pressed, with the token from the link", async () => {
    mocks.unsubscribe.mockResolvedValue({ data: { weeklySummary: false } });
    renderPage();
    fireEvent.click(confirm());
    await screen.findByText(/no longer receive the weekly summary/);
    expect(mocks.unsubscribe).toHaveBeenCalledTimes(1);
    expect(mocks.unsubscribe).toHaveBeenCalledWith("tok.sig");
  });

  it("offers to receive it again after unsubscribing", async () => {
    mocks.unsubscribe.mockResolvedValue({ data: { weeklySummary: false } });
    mocks.resubscribe.mockResolvedValue({ data: { weeklySummary: true } });
    renderPage();
    fireEvent.click(confirm());
    fireEvent.click(await screen.findByRole("button", { name: "Receive it again" }));
    await screen.findByText(/receive the weekly summary again/);
    expect(mocks.resubscribe).toHaveBeenCalledWith("tok.sig");
  });

  it("says the link is not valid, and lets the person try again", async () => {
    mocks.unsubscribe.mockRejectedValueOnce(new ApiError(404, "no", "UNSUBSCRIBE_LINK_INVALID"));
    renderPage();
    fireEvent.click(confirm());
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
