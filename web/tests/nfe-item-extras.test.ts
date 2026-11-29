import { describe, expect, it } from "vitest";
import { fromDocument, toCreateInput, totalsPreview, paidPreview } from "@/lib/nfe-form";
import { fromNfceDocument, toNfceInput } from "@/lib/nfce-form";
import type { NfeDocument } from "@/lib/nfe";

/** Issued by the API: vProd 20, item freight 5 and discount 2, so vNF and the payment are 23. */
const doc = (payments = [{ tPag: "17", amount: "23.00" }]) => ({
  companyId: "c1", natOp: "Venda", additionalInfo: null,
  recipient: { taxId: "12345678909", name: "Maria", indIeDest: 9, stateRegistration: null, email: null, address: { street: "Rua", number: "1", complement: null, district: "Centro", zip: "01001000", cityCode: "3550308", city: "SP", state: "SP" } },
  items: [{ nItem: 1, code: "A", description: "D", ncm: "61091000", cfop: "5102", unit: "UN", quantity: "2.0000", unitPrice: "10.0000000000", total: "20.00", discount: "2.00", freight: "5.00", insurance: "0.00", other: "0.00", tax: { csosn: "102" } }],
  payment: { payments, change: "0.00" },
}) as unknown as NfeDocument;

describe("item discount, freight, insurance and other expenses", () => {
  it("the total is goods + freight + insurance + other - discount, like the vNF", () => {
    expect(totalsPreview([{ quantity: "2", unitPrice: "10,00", freight: "5,00", discount: "2,00" }])).toBe(23);
    expect(totalsPreview([{ quantity: "1", unitPrice: "10,00", insurance: "1,50", other: "0,50" }])).toBe(12);
  });

  it("copying a note keeps them and the payment matches the total", () => {
    const form = fromDocument(doc());
    expect(form.items[0]).toMatchObject({ freight: "5,00", discount: "2,00", insurance: "", other: "" });
    expect(paidPreview(form.payments, form.change)).toBe(totalsPreview(form.items));
    const input = toCreateInput(form);
    expect(input.items[0]).toMatchObject({ freight: 5, discount: 2 });
    expect(input.payments).toEqual([{ tPag: "17", amount: 23 }]);
  });

  it("a copied note with one payment that differs gets the total; with several, they are left alone", () => {
    expect(fromDocument(doc([{ tPag: "17", amount: "20.00" }])).payments).toEqual([{ tPag: "17", amount: "23,00" }]);
    const two = fromDocument(doc([{ tPag: "17", amount: "10.00" }, { tPag: "01", amount: "10.00" }]));
    expect(two.payments.map((payment) => payment.amount)).toEqual(["10,00", "10,00"]);
  });

  it("the NFC-e copy keeps them too", () => {
    const form = fromNfceDocument(doc());
    expect(form.items[0]).toMatchObject({ freight: "5,00", discount: "2,00" });
    expect(form.payments[0].amount).toBe("23,00");
    expect(toNfceInput(form).items[0]).toMatchObject({ freight: 5, discount: 2 });
  });

  it("the request only carries them when above 0", () => {
    const plain = { ...doc(), items: [{ ...doc().items[0], discount: "0.00", freight: "0.00" }] } as NfeDocument;
    const form = fromDocument(plain);
    const item = toCreateInput(form).items[0];
    expect(item).not.toHaveProperty("freight");
    expect(item).not.toHaveProperty("discount");
    expect(item).not.toHaveProperty("insurance");
    expect(item).not.toHaveProperty("other");
    form.items[0].other = "0,00";
    expect(toCreateInput(form).items[0]).not.toHaveProperty("other");
    form.items[0].other = "1,00";
    expect(toCreateInput(form).items[0]).toMatchObject({ other: 1 });
  });
});
