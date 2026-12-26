import type { InvoiceSummary } from "@/lib/api";
import { copyInvoiceHref } from "@/lib/invoice-copy";
import { INVOICE_ORIGINS, type InvoiceOriginKind } from "@/lib/invoice-origin";
import { NFE_STATUSES, type NfeDocument } from "@/lib/nfe";
import type { Invoice } from "@/lib/types";
import type { NoteKind } from "@/components/dashboard/new-invoice-menu";

export type NoteTab = "all" | NoteKind;

/** One line of the "Notas" table, whatever the type of the note. */
export interface NoteRow {
  id: string;
  type: NoteKind;
  customerName: string;
  description: string;
  itemCount: number;
  status: string;
  number: number | null;
  amount: number;
  createdAt: string;
  scheduledFor: string | null;
  portalFlag: string | null;
  errorCode: string | null;
  errorMessage: string | null;
}

export const fromInvoice = (invoice: Invoice): NoteRow => ({
  id: invoice.id, type: "nfse", customerName: invoice.customerName ?? "", description: invoice.serviceDescription ?? "", itemCount: 0,
  status: invoice.status, number: invoice.nfseNumber ?? null, amount: invoice.amount, createdAt: invoice.createdAt,
  scheduledFor: invoice.scheduledFor ?? null, portalFlag: invoice.portalFlag ?? null, errorCode: invoice.lastErrorCode ?? null, errorMessage: invoice.lastErrorMessage ?? null,
});

export const fromNfe = (doc: NfeDocument): NoteRow => ({
  id: doc.id, type: doc.type, customerName: doc.recipient?.name ?? "", description: doc.items?.[0]?.description ?? "", itemCount: doc.items?.length ?? 0,
  status: doc.status, number: doc.number, amount: Number(doc.totals.vNF), createdAt: doc.createdAt,
  scheduledFor: null, portalFlag: null, errorCode: doc.lastError?.code ?? null, errorMessage: doc.lastError?.message ?? null,
});

export const fromSummary = (note: InvoiceSummary): NoteRow => ({
  id: note.id, type: note.type, customerName: note.customerName ?? "", description: note.description ?? "", itemCount: note.itemCount ?? 0,
  status: note.status, number: note.number, amount: Number(note.amount ?? 0), createdAt: note.createdAt,
  scheduledFor: note.scheduledFor, portalFlag: note.portalFlag, errorCode: note.errorCode, errorMessage: note.errorMessage,
});

export const noteHref = (note: Pick<NoteRow, "id" | "type">) => (note.type === "nfse" ? `/app/invoices/${note.id}` : `/app/nfe/${note.id}`);

/** "Corrigir" on a rejected note, "Repetir" on the others: both open a form filled from it. */
export function noteAction(note: Pick<NoteRow, "id" | "type" | "status">, can: (permission: string) => boolean): { label: "fix" | "repeat"; href: string } | null {
  if (!can(note.type === "nfse" ? "nfse.invoices.issue" : "nfe.documents.issue")) return null;
  const label = note.status === "rejected" ? "fix" : "repeat";
  if (note.type === "nfse") return { label, href: copyInvoiceHref(note.id) };
  // A rejected NF-e or NFC-e keeps its number: it is sent again, not copied.
  return { label, href: `/app/nfe/new?${label === "fix" ? "resubmit" : "from"}=${note.id}` };
}

/** The types the member may read, and the tabs they get: none with a single type. */
export function noteTabs(can: (permission: string) => boolean): { types: NoteKind[]; tabs: NoteTab[] } {
  const types: NoteKind[] = [
    ...(can("nfse.invoices.view") ? (["nfse"] as const) : []),
    ...(can("nfe.documents.view") ? (["nfe", "nfce"] as const) : []),
  ];
  return { types, tabs: types.length > 1 ? ["all", ...types] : [] };
}

const NFSE_SITUATIONS = ["authorized", "processing", "manual_review", "rejected", "cancelled"] as const;

/** The states offered by "Situação" on a tab. `scheduled` and `sales` are not states of the API. */
export function situationsFor(tab: NoteTab, can: (permission: string) => boolean): string[] {
  const scheduled = can("nfse.invoices.view") ? ["scheduled"] : [];
  const sales = can("integrations.view") ? ["sales"] : [];
  if (tab === "nfse") return [...scheduled, ...NFSE_SITUATIONS, ...sales];
  if (tab === "nfe" || tab === "nfce") return [...scheduled, ...NFE_STATUSES];
  const states = new Set<string>([...NFSE_SITUATIONS, ...NFE_STATUSES]);
  return [...scheduled, ...states, ...sales];
}

/**
 * The origins the API can answer on a tab. "Painel" and "API" are only told apart on NFS-e, and the
 * NF-e and NFC-e lists have no origin filter.
 */
export function originsFor(tab: NoteTab): readonly InvoiceOriginKind[] {
  if (tab === "nfse") return INVOICE_ORIGINS;
  if (tab === "all") return ["integration", "schedule", "import"];
  return [];
}
