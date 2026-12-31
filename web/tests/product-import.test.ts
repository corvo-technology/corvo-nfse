import { describe, expect, it, vi } from "vitest";
import { parsePrice, reviewLines, sendInBatches, toBatchItem, IMPORT_FIELDS, type ImportLine, type ImportValues } from "@/lib/product-import";
import { formErrors, toNewInput, toPatch, EMPTY_FORM } from "@/lib/product-form";
import { missingKey } from "@/lib/nfe-products";
import type { ProductBatchResult, ProductFavorite, ProductFavoriteInput } from "@/lib/types";

const product = (id: string, description: string, code: string, extra: Partial<ProductFavorite> = {}): ProductFavorite => ({ id, companyId: "c1", description, code, gtin: null, ncm: "69120000", cest: null, cfop: "5102", cfopInterstate: "6102", unit: "UN", unitPrice: 39.9, csosn: null, origin: null, createdAt: "2026-01-01T00:00:00Z", ...extra });
const line = (number: number, values: Partial<ImportValues>): ImportLine => ({ line: number, values: { ...(Object.fromEntries(IMPORT_FIELDS.map((f) => [f, ""])) as ImportValues), ...values } });
const saved = [product("p1", "Caneca", "CAN-01"), product("p2", "Sem código", "")];

describe("comparison with the saved products", () => {
  it("matches by code, and by name without a code", () => {
    const rows = reviewLines([line(2, { description: "Caneca nova", code: "can-01", unitPrice: "42,90" }), line(3, { description: "sem código" }), line(4, { description: "Avental" })], saved);
    expect(rows.map((r) => [r.status, r.target?.id])).toEqual([["update", "p1"], ["update", "p2"], ["new", undefined]]);
    expect(rows[0].changed).toEqual(["description", "unitPrice"]);
    expect(rows[2].missing).toBe("ncmCfop");
  });

  it("leaves an empty cell out, so the saved value stays", () => {
    const [row] = reviewLines([line(2, { description: "Caneca", code: "CAN-01", unitPrice: "42,90" })], saved);
    expect(toBatchItem(row)).toEqual({ description: "Caneca", code: "CAN-01", unitPrice: 42.9 });
    expect(row.missing).toBeNull();
    const [created] = reviewLines([line(2, { description: "Avental" })], saved);
    expect(toBatchItem(created)).toEqual({ description: "Avental", unit: "UN" });
  });

  it("holds a line without a name, with a repeated code or name, or with a bad value", () => {
    const rows = reviewLines([
      line(2, { code: "BOL-01" }),
      line(9, { description: "Caderno pautado", code: "CAD-10" }),
      line(21, { description: "Caderno sem pauta", code: "cad-10" }),
      line(22, { description: "Pôster" }),
      line(23, { description: "pôster" }),
      line(24, { description: "Chaveiro", ncm: "123" }),
      line(25, { description: "Caneca", code: "OUTRO" }),
    ], saved);
    expect(rows.map((r) => r.problem?.kind)).toEqual(["noName", "repeatedCode", "repeatedCode", "repeatedName", "repeatedName", "invalid", "nameTaken"]);
    expect(rows[1].problem).toMatchObject({ lines: [21] });
  });

  it("does not let two lines write on the same product", () => {
    const rows = reviewLines([line(2, { description: "Caneca grande", code: "CAN-01" }), line(3, { description: "Caneca" })], saved);
    expect(rows.map((r) => r.problem)).toEqual([{ kind: "repeatedName", lines: [3] }, { kind: "repeatedName", lines: [2] }]);
  });

  it("reads prices as typed in Brazil and abroad", () => {
    expect(["R$ 1.234,50", "1234.5", "1,234.50", "10", "0,1234"].map(parsePrice)).toEqual([1234.5, 1234.5, 1234.5, 10, 0.1234]);
    expect(["abc", "-1", "0,12345", ""].map(parsePrice)).toEqual([null, null, null, null]);
  });
});

describe("sending in parts", () => {
  const rows = Array.from({ length: 450 }, (_, i) => line(i + 2, { description: `P${i}` }));
  const ok = (items: ProductFavoriteInput[]): ProductBatchResult => ({ results: items.map((_, index) => ({ index, status: "created" })), created: items.length, updated: 0, errors: 0 });

  it("goes 200 at a time and tells the progress", async () => {
    const send = vi.fn(async (items: ProductFavoriteInput[]) => ok(items));
    const progress = vi.fn();
    const outcome = await sendInBatches(rows, send, progress);
    expect(send.mock.calls.map((c) => c[0].length)).toEqual([200, 200, 50]);
    expect(progress.mock.calls).toEqual([[200, 450], [400, 450], [450, 450]]);
    expect(outcome.created).toHaveLength(450);
  });

  it("keeps the other parts when one fails, and says which lines did not go", async () => {
    let call = 0;
    const outcome = await sendInBatches(rows, async (items) => { if (++call === 2) throw new Error("down"); return ok(items); });
    expect(outcome.created).toHaveLength(250);
    expect(outcome.unsent).toHaveLength(200);
    expect(outcome.unsent[0]).toBe(202);
  });

  it("separates a refused item from one to send again", async () => {
    const outcome = await sendInBatches(rows.slice(0, 2), async () => ({ results: [{ index: 0, status: "error", errors: [{ code: "ERROR_PRODUCT_CODE_TAKEN", message: "x" }] }, { index: 1, status: "error", errors: [{ code: "ERROR_INTERNAL", message: "x" }] }], created: 0, updated: 0, errors: 2 }));
    expect([...outcome.refused.keys()]).toEqual([2]);
    expect(outcome.unsent).toEqual([3]);
  });
});

describe("form", () => {
  it("requires only the name", () => {
    expect(formErrors(EMPTY_FORM)).toEqual(["description"]);
    expect(formErrors({ ...EMPTY_FORM, description: "Caneca" })).toEqual([]);
    expect(formErrors({ ...EMPTY_FORM, description: "x", ncm: "12", cfopInterstate: "5102" })).toEqual(["ncm", "cfopInterstate"]);
  });

  it("takes only a 5xxx CFOP inside the state, in the form and in the sheet", () => {
    expect(formErrors({ ...EMPTY_FORM, description: "x", cfop: "6102" })).toEqual(["cfop"]);
    expect(formErrors({ ...EMPTY_FORM, description: "x", cfop: "5.102" })).toEqual([]);
    const [wrong] = reviewLines([line(2, { description: "Avental", cfop: "6102" })], []);
    expect(wrong.problem).toEqual({ kind: "invalid", field: "cfop" });
  });

  it("counts a saved CFOP that does not start with 5 as missing, without changing it", () => {
    expect(missingKey({ ncm: "69120000", cfop: "6102", cfopInterstate: "6102" })).toBe("cfop");
    const stored = [product("p3", "Copo", "COP-1", { cfop: "6102" })];
    const [row] = reviewLines([line(2, { description: "Copo", code: "COP-1" })], stored);
    expect([row.status, row.missing]).toEqual(["update", "cfop"]);
    expect(toBatchItem(row)).not.toHaveProperty("cfop");
  });

  it("clears an empty field with null on edit, and leaves it out on create", () => {
    const form = { ...EMPTY_FORM, description: " Caneca ", ncm: "6912.00.00" };
    expect(toPatch(form)).toEqual({ description: "Caneca", code: null, unit: "UN", unitPrice: null, ncm: "69120000", cfop: null, cfopInterstate: null, csosn: null, origin: null, gtin: null, cest: null });
    expect(toNewInput(form)).toEqual({ description: "Caneca", unit: "UN", ncm: "69120000" });
  });

  it("warns only about NCM and the two CFOPs", () => {
    expect(missingKey(saved[0])).toBeNull();
    expect(missingKey({ ncm: null, cfop: "5102", cfopInterstate: null })).toBe("ncmCfopInterstate");
    expect(missingKey({ ncm: "69120000", cfop: null, cfopInterstate: null })).toBe("cfop");
  });
});
