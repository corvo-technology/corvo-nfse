/** The statement of a workspace's notes: its ledger rows, already interpreted for the panel. */
export const USAGE_ENTRY_FILTERS = ['used', 'returned', 'purchased'] as const;
export type UsageEntryFilter = (typeof USAGE_ENTRY_FILTERS)[number];

export type UsageEntryDocumentType = 'nfse' | 'nfe' | 'nfce';

export type UsageEntry = {
  id: string;
  /** `pack` opened a pack of product notes with one avulso; `other_workspace` hides another's note. */
  kind:
    | 'note'
    | 'returned'
    | 'other_workspace'
    | 'other_workspace_returned'
    | 'pack'
    | 'purchase'
    | 'courtesy'
    | 'adjustment'
    | 'other';
  document: {
    type: UsageEntryDocumentType;
    id: string | null;
    number: string | null;
    customer_name: string | null;
    status: string | null;
  } | null;
  /** What paid. */
  balance: 'plan' | 'avulso' | 'pack' | 'shared';
  unit: 'note' | 'avulso';
  quantity: number;
  /** Purchases only, and only what the ledger really has. */
  payment: {
    method: 'pix' | 'card' | null;
    amount_cents: number | null;
  } | null;
  created_at: string;
};
