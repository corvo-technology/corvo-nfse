import { describe, expect, it } from "vitest";
import { toItemFields, toProductInput } from "@/lib/nfe-products";
import type { ProductFavorite } from "@/lib/types";

const bare: ProductFavorite = { id: "p1", companyId: "c1", description: "Camiseta", code: "", gtin: null, ncm: null, cest: null, cfop: null, unit: "UN", unitPrice: null, csosn: null, origin: null, createdAt: "2026-11-01T00:00:00Z" };

describe("saved product without NCM and price", () => {
  it("leaves the fields of the note item empty, for the person to fill", () => {
    expect(toItemFields(bare)).toMatchObject({ ncm: "", unitPrice: "" });
  });

  it("does not send an empty price, so it never turns into zero", () => {
    const item = { ...toItemFields(bare), ncm: "61091000" };
    expect(toProductInput(item)).not.toHaveProperty("unitPrice");
    expect(toProductInput({ ...item, unitPrice: "0,00" })).toMatchObject({ unitPrice: 0 });
  });
});
