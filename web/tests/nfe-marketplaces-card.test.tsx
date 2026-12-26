// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NfeMarketplacesCard } from "@/components/companies/nfe-marketplaces-card";
import { ApiError } from "@/lib/api";
import messages from "@/messages/en.json";

const mocks = vi.hoisted(() => ({ list: vi.fn(), save: vi.fn(), remove: vi.fn() }));
vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  nfeMarketplaces: { list: mocks.list, save: mocks.save, remove: mocks.remove },
}));

const tiktok = { id: "m1", companyId: "c1", name: "TikTok Shop", cnpj: "11222333000181", storeId: "minha-loja", createdAt: "2026-12-01T00:00:00Z" };
const t = messages.NfeMarketplaces;
const renderCard = (canManage = true) => render(<NextIntlClientProvider locale="en" messages={messages}><NfeMarketplacesCard companyId="c1" canManage={canManage} /></NextIntlClientProvider>);
const fill = (name: string, cnpj: string, storeId: string) => {
  fireEvent.change(screen.getByLabelText(new RegExp(`^${t.name}`)), { target: { value: name } });
  fireEvent.change(screen.getByLabelText(new RegExp(`^${t.cnpj}`)), { target: { value: cnpj } });
  fireEvent.change(screen.getByLabelText(new RegExp(`^${t.storeId}`)), { target: { value: storeId } });
};

beforeEach(() => { vi.clearAllMocks(); mocks.list.mockResolvedValue([tiktok]); mocks.remove.mockResolvedValue(undefined); });
afterEach(cleanup);

describe("NfeMarketplacesCard", () => {
  it("lists the saved marketplaces with the CNPJ masked", async () => {
    renderCard();
    await screen.findByText("TikTok Shop");
    expect(screen.getByText("11.222.333/0001-81 · Store: minha-loja")).toBeTruthy();
    expect(mocks.list).toHaveBeenCalledWith("c1", expect.anything());
  });

  it("says when there is none", async () => {
    mocks.list.mockResolvedValue([]);
    renderCard();
    await screen.findByText(t.empty);
  });

  it("saves a new one and keeps the button off until name, CNPJ and store id are there", async () => {
    const shopee = { ...tiktok, id: "m2", name: "Shopee", cnpj: "27125453000109", storeId: "loja-shopee" };
    mocks.save.mockResolvedValue(shopee);
    renderCard();
    await screen.findByText("TikTok Shop");
    const add = screen.getByRole("button", { name: t.add }) as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    fill(" Shopee ", "27125453000109", " loja-shopee ");
    expect(add.disabled).toBe(false);
    fireEvent.click(add);
    await screen.findByText(t.saved);
    expect(mocks.save).toHaveBeenCalledWith("c1", { name: "Shopee", cnpj: "27.125.453/0001-09", storeId: "loja-shopee" });
    expect(screen.getByText("Shopee")).toBeTruthy();
  });

  it("shows the API error, such as an invalid CNPJ", async () => {
    mocks.save.mockRejectedValue(new ApiError(422, "The CNPJ of the marketplace is not valid", "MARKETPLACE_CNPJ_INVALID"));
    renderCard();
    await screen.findByText("TikTok Shop");
    fill("X", "11222333000182", "loja");
    fireEvent.click(screen.getByRole("button", { name: t.add }));
    expect((await screen.findByRole("alert")).textContent).toBe(messages.ApiErrors.marketplace_cnpj_invalid);
  });

  it("removes one", async () => {
    renderCard();
    fireEvent.click(await screen.findByRole("button", { name: t.remove }));
    await waitFor(() => expect(screen.queryByText("TikTok Shop")).toBeNull());
    expect(mocks.remove).toHaveBeenCalledWith("c1", "m1");
  });

  it("without nfe.documents.issue only lists them", async () => {
    renderCard(false);
    await screen.findByText("TikTok Shop");
    expect(screen.queryByRole("button", { name: t.remove })).toBeNull();
    expect(screen.queryByRole("button", { name: t.add })).toBeNull();
    expect(screen.getByText(t.readOnly)).toBeTruthy();
  });
});
