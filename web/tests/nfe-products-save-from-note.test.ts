// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { productFavorites } from "@/lib/api";
import { importLocalProducts, LOCAL_PRODUCTS_KEY, toProductInput, type SavedProduct } from "@/lib/nfe-products";

const item: SavedProduct = { code: "", description: "Camiseta", ncm: "6109.10.00", cfop: "", unit: " ", unitPrice: "", csosn: "" };

describe("saving a note item as a product", () => {
  it("leaves the empty fields out, so the saved values are kept", () => {
    expect(toProductInput(item)).toStrictEqual({ description: "Camiseta", ncm: "61091000" });
  });

  it("sends a 5xxx CFOP as the one of the company state", () => {
    const input = toProductInput({ ...item, cfop: "5102" });
    expect(input).toMatchObject({ cfop: "5102" });
    expect(input).not.toHaveProperty("cfopInterstate");
  });

  it("sends a 6xxx CFOP as the one for another state", () => {
    const input = toProductInput({ ...item, cfop: "6102" });
    expect(input).toMatchObject({ cfopInterstate: "6102" });
    expect(input).not.toHaveProperty("cfop");
  });

  it.each(["7102", "1102", "510", "abc"])("does not send the CFOP %s", (cfop) => {
    const input = toProductInput({ ...item, cfop });
    expect(input).not.toHaveProperty("cfop");
    expect(input).not.toHaveProperty("cfopInterstate");
  });
});

describe("moving the old browser list", () => {
  beforeEach(() => { localStorage.clear(); vi.restoreAllMocks(); });

  it("does not send what the old product does not have", async () => {
    const save = vi.spyOn(productFavorites, "save").mockResolvedValue({} as never);
    localStorage.setItem(LOCAL_PRODUCTS_KEY, JSON.stringify([{ description: "Camiseta", ncm: "61091000", cfop: "6102" }]));
    await importLocalProducts("c1");
    expect(save.mock.calls[0][1]).toStrictEqual({ description: "Camiseta", ncm: "61091000", cfopInterstate: "6102" });
  });
});
