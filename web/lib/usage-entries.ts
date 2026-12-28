/** A line of the statement, as `GET /billing/usage/entries` answers it. */
export type UsageEntryFilter = "used" | "returned" | "purchased";

export interface UsageEntry {
  id: string;
  kind: "note" | "returned" | "other_workspace" | "other_workspace_returned" | "pack" | "purchase" | "courtesy" | "adjustment" | "other";
  document: { type: "nfse" | "nfe" | "nfce"; id: string | null; number: string | null; customer_name: string | null; status: string | null } | null;
  balance: "plan" | "avulso" | "pack" | "shared";
  unit: "note" | "avulso";
  quantity: number;
  payment: { method: "pix" | "card" | null; amount_cents: number | null } | null;
  created_at: string;
}
