"use client";

import Link from "next/link";
import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useAuth } from "@/lib/auth";

/** The notes this member may issue, in the order they are offered. Shared with the mobile bottom bar. */
export function useNewInvoiceOptions(): Array<{ href: string; label: string }> {
  const t = useTranslations("Overview");
  const { can } = useAuth();
  const options: Array<{ href: string; label: string }> = [];
  if (can("nfse.invoices.issue")) options.push({ href: "/app/invoices/new", label: t("newService") });
  if (can("nfe.documents.issue")) options.push({ href: "/app/nfe/new", label: t("newProduct") }, { href: "/app/nfe/new?type=nfce", label: t("newConsumer") });
  return options;
}

/**
 * "Nova nota". With more than one kind of note available the button asks which one (service, product or
 * consumer sale); otherwise it goes straight to the form.
 */
export function NewInvoiceMenu() {
  const t = useTranslations("Overview");
  const options = useNewInvoiceOptions();
  if (options.length === 0) return null;
  if (options.length === 1)
    return <Link href={options[0].href} className="btn btn-accent"><Plus size={15} aria-hidden />{t("newInvoice")}</Link>;
  return (
    <details className="relative">
      <summary className="btn btn-accent cursor-pointer list-none"><Plus size={15} aria-hidden />{t("newInvoice")}</summary>
      <div role="menu" aria-label={t("newChoose")} className="absolute right-0 z-10 mt-2 flex min-w-60 flex-col gap-1 rounded-[12px] border border-border bg-surface p-2 shadow-lg">
        {options.map((option) => <Link key={option.href} role="menuitem" href={option.href} className="rounded-md px-3 py-2 text-sm hover:bg-white/5">{option.label}</Link>)}
      </div>
    </details>
  );
}
