// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ProductsPage from "@/app/(dashboard)/app/products/page";
import { ProductFormScreen } from "@/components/products/product-form";
import { ProductReview } from "@/components/products/product-review";
import { Sidebar } from "@/components/dashboard/sidebar";
import { ApiError } from "@/lib/api";
import { IMPORT_FIELDS, type ImportLine, type ImportValues } from "@/lib/product-import";
import type { ProductFavorite } from "@/lib/types";
import messages from "@/messages/en.json";

const mocks = vi.hoisted(() => ({ list: vi.fn(), remove: vi.fn(), save: vi.fn(), update: vi.fn(), saveBatch: vi.fn(), companies: vi.fn(), push: vi.fn(), permissions: new Set<string>() }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(), useRouter: () => ({ push: mocks.push, replace: vi.fn() }), usePathname: () => "/app/products" }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ can: (p: string) => mocks.permissions.has(p), fiscalEnvironment: "test", tenantId: "t1", isPlatformAdmin: false }) }));
vi.mock("@/lib/nfe", async (original) => ({ ...await original<typeof import("@/lib/nfe")>(), getNfeSettings: async () => ({ defaultCsosn: "102", defaultOrigin: 0 }) }));
vi.mock("@/lib/use-referral-menu", () => ({ useReferralMenu: () => false }));
vi.mock("@/lib/use-sign-out", () => ({ useSignOut: () => ({ signOut: vi.fn(), busy: false, failed: false }) }));
vi.mock("@/lib/use-workspace-usage", () => ({ useWorkspaceUsage: () => ({ data: null }) }));
vi.mock("@/lib/deployment-config-context", () => ({ useBillingEnabled: () => false, useDeploymentConfig: () => ({ deploymentMode: "self-hosted" }) }));
vi.mock("@/components/locale-switcher", () => ({ useSwitchLocale: () => vi.fn() }));
vi.mock("@/components/support/support-contacts", () => ({ SidebarHelp: () => null }));
vi.mock("@/lib/api", async (original) => {
  const api = await original<typeof import("@/lib/api")>();
  return {
    ...api,
    collectAll: async () => mocks.companies(),
    productFavorites: { list: mocks.list, save: mocks.save, update: mocks.update, saveBatch: mocks.saveBatch, remove: mocks.remove },
  };
});

const product = (id: string, description: string, code: string, extra: Partial<ProductFavorite> = {}): ProductFavorite => ({ id, companyId: "c1", description, code, gtin: null, ncm: "61091000", cest: null, cfop: "5102", cfopInterstate: "6102", unit: "UN", unitPrice: 49.9, csosn: null, origin: null, createdAt: "2026-11-01T00:00:00Z", ...extra });
const t = messages.Products;
const wrap = (node: React.ReactNode) => render(<NextIntlClientProvider locale="en" messages={messages}>{node}</NextIntlClientProvider>);
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => {
  localStorage.clear();
  for (const mock of [mocks.list, mocks.remove, mocks.save, mocks.update, mocks.saveBatch, mocks.push]) mock.mockReset();
  mocks.permissions = new Set(["nfe.documents.view", "nfe.documents.issue"]);
  mocks.companies.mockResolvedValue([{ id: "c1", legalName: "Acme Ltda", tradeName: "Acme" }]);
  mocks.list.mockResolvedValue([product("p1", "Camiseta", "CAM-1"), product("p2", "Calça", "CAL-2", { cfopInterstate: null })]);
});
afterEach(cleanup);

describe("menu", () => {
  const items = () => screen.queryAllByRole("link", { name: messages.Sidebar.nav.products });
  it("shows Products after Customers only with an NF-e permission", () => {
    mocks.permissions.add("nfse.invoices.view");
    wrap(<Sidebar activePath="/app/products" open onClose={() => undefined} />);
    const hrefs = screen.getAllByRole("link").map((link) => link.getAttribute("href"));
    expect(hrefs.indexOf("/app/products")).toBe(hrefs.indexOf("/app/customers") + 1);
    cleanup();
    mocks.permissions = new Set(["nfse.invoices.view"]);
    wrap(<Sidebar activePath="/app" open onClose={() => undefined} />);
    expect(items()).toHaveLength(0);
  });
});

describe("Products page", () => {
  it("searches by name or code and shows only the ones missing tax data", async () => {
    wrap(<ProductsPage />);
    const table = () => within(screen.getByRole("table"));
    await screen.findByRole("table");
    expect(table().getByText(t.missing.cfopInterstate)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: t.onlyMissing }));
    expect(table().queryByText("Camiseta")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: t.showAll }));
    type(t.search.label, "cam-1");
    expect(table().queryByText("Calça")).toBeNull();
    expect(table().getByRole("link", { name: "Edit Camiseta" }).getAttribute("href")).toBe("/app/products/p1?company=c1");
  });

  it("shows a dash for a product saved without NCM and price", async () => {
    mocks.list.mockResolvedValue([product("p3", "Boné", "BON-1", { ncm: null, unitPrice: null })]);
    wrap(<ProductsPage />);
    const table = within(await screen.findByRole("table"));
    expect(table.getAllByText("—")).toHaveLength(2);
  });

  it("offers no action without the permission to issue", async () => {
    mocks.permissions = new Set(["nfe.documents.view"]);
    wrap(<ProductsPage />);
    await screen.findByRole("table");
    expect(screen.queryByRole("link", { name: t.new })).toBeNull();
    expect(screen.queryByRole("link", { name: "Edit Camiseta" })).toBeNull();
  });
});

describe("product form", () => {
  it("clears an emptied field with null and shows a repeated code on the field", async () => {
    mocks.update.mockRejectedValue(new ApiError(409, "taken", "PRODUCT_CODE_TAKEN"));
    wrap(<ProductFormScreen productId="p1" />);
    await screen.findByDisplayValue("CAM-1");
    type(t.form.ncm, "");
    fireEvent.click(screen.getByRole("button", { name: t.form.save }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalled());
    expect(mocks.update.mock.calls[0].slice(0, 2)).toEqual(["c1", "p1"]);
    expect(mocks.update.mock.calls[0][2]).toMatchObject({ ncm: null, code: "CAM-1", csosn: null });
    await waitFor(() => expect(screen.getByLabelText(t.form.code).getAttribute("aria-invalid")).toBe("true"));
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it("does not let a new product overwrite one with the same name", async () => {
    wrap(<ProductFormScreen />);
    await screen.findByRole("button", { name: t.form.save });
    type(t.form.name, "camiseta");
    fireEvent.click(screen.getByRole("button", { name: t.form.save }));
    expect(await screen.findByText(t.form.nameTaken)).toBeTruthy();
    expect(mocks.save).not.toHaveBeenCalled();
    type(t.form.name, "Avental");
    fireEvent.click(screen.getByRole("button", { name: t.form.save }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledWith("c1", { description: "Avental", unit: "UN" }));
  });

  it("asks before deleting", async () => {
    mocks.remove.mockResolvedValue(undefined);
    wrap(<ProductFormScreen productId="p1" />);
    fireEvent.click(await screen.findByRole("button", { name: t.form.delete }));
    expect(mocks.remove).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: t.remove.confirm }));
    await waitFor(() => expect(mocks.remove).toHaveBeenCalledWith("c1", "p1"));
  });
});

describe("check and save", () => {
  const line = (number: number, values: Partial<ImportValues>): ImportLine => ({ line: number, values: { ...(Object.fromEntries(IMPORT_FIELDS.map((f) => [f, ""])) as ImportValues), ...values } });
  const review = (lines: ImportLine[]) => wrap(<ProductReview fileName="p.csv" companyId="c1" companyName="Acme" lines={lines} products={[]} onRestart={() => undefined} />);

  it("fixes a line on the spot and then saves it", async () => {
    mocks.saveBatch.mockImplementation(async (_company: string, sent: unknown[]) => ({ results: sent.map((_, index) => ({ index, status: "created" })) }));
    review([line(2, { code: "B-1" }), line(3, { description: "Bolsa" })]);
    expect(screen.getByRole("button", { name: "Save 1 product" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: `${t.review.noName.action}: row 2` }));
    type("Name of row 2", "Boné");
    fireEvent.click(screen.getByRole("button", { name: t.review.confirm }));
    fireEvent.click(screen.getByRole("button", { name: "Save 2 products" }));
    expect(await screen.findByRole("link", { name: t.review.seeProducts })).toBeTruthy();
    expect(screen.getByText("2 products saved")).toBeTruthy();
  });

  it("sends again only the part that failed", async () => {
    let call = 0;
    mocks.saveBatch.mockImplementation(async (_company: string, sent: unknown[]) => {
      if (++call === 2) throw new ApiError(0, "down");
      return { results: sent.map((_, index) => ({ index, status: "created" })) };
    });
    review(Array.from({ length: 250 }, (_, i) => line(i + 2, { description: `P${i}` })));
    fireEvent.click(screen.getByRole("button", { name: "Save 250 products" }));
    fireEvent.click(await screen.findByRole("button", { name: "Try again (50)" }));
    await screen.findByText("250 products saved");
    expect(mocks.saveBatch.mock.calls.map((c) => c[1].length)).toEqual([200, 50, 50]);
  });
});
