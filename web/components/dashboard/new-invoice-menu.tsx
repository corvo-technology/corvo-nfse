"use client";

import Link from "next/link";
import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";

export type NoteKind = "nfse" | "nfe" | "nfce";

export const NEW_NOTE_HREF: Record<NoteKind, string> = {
  nfse: "/app/invoices/new",
  nfe: "/app/nfe/new",
  nfce: "/app/nfe/new?type=nfce",
};

/** The kinds of note this member may issue, in the order they are offered. */
export function issuableKinds(can: (permission: string) => boolean): NoteKind[] {
  return [
    ...(can("nfse.invoices.issue") ? (["nfse"] as const) : []),
    ...(can("nfe.documents.issue") ? (["nfe", "nfce"] as const) : []),
  ];
}

/** Where "Nova nota" goes: the question "what did you sell?", or the form when there is only one answer. */
export function useNewNoteHref(): string | null {
  const { can } = useAuth();
  const kinds = issuableKinds(can);
  if (kinds.length === 0) return null;
  return kinds.length === 1 ? NEW_NOTE_HREF[kinds[0]] : "/app/invoices/choose";
}

/** "Nova nota" of a page header. `triggerClassName` makes the button bigger on a screen that asks for it. */
export function NewInvoiceMenu({ triggerClassName }: { triggerClassName?: string } = {}) {
  const t = useTranslations("Overview");
  const href = useNewNoteHref();
  if (!href) return null;
  return <Link href={href} className={cn("btn btn-accent", triggerClassName)}><Plus size={15} aria-hidden />{t("newInvoice")}</Link>;
}
