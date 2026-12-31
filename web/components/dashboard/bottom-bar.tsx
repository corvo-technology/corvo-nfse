"use client";

import Link from "next/link";
import { Contact, FileText, Home, Menu, Plus, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { useAuth } from "@/lib/auth";
import { canOpenPath } from "@/lib/route-permissions";
import { useNewNoteHref } from "@/components/dashboard/new-invoice-menu";

/** The issuing screens have a bar of their own. */
const HIDDEN_ON = ["/app/invoices/new", "/app/nfe/new"];

const ITEM = "flex min-h-14 w-full min-w-0 cursor-pointer flex-col items-center justify-center gap-1 px-1 text-[12.5px] leading-tight transition-colors";

/** Fixed navigation for phones: the four most used places and the full menu. */
export function BottomBar({ pathname, menuOpen, onMenu }: { pathname: string; menuOpen: boolean; onMenu: () => void }) {
  const t = useTranslations("BottomBar");
  const { can } = useAuth();
  const newNoteHref = useNewNoteHref();

  if (HIDDEN_ON.includes(pathname)) return null;

  const notes = canOpenPath("/app/invoices", can);
  const inside = (href: string) => pathname === href || pathname.startsWith(`${href}/`);

  const link = (href: string, label: string, Icon: LucideIcon, active: boolean) => (
    <li>
      <Link href={href} aria-current={active ? "page" : undefined} className={cn(ITEM, active ? "font-semibold text-text" : "text-text-2")}>
        <Icon size={21} aria-hidden className={active ? "text-accent" : "text-text-3"} />
        <span className="max-w-full truncate">{label}</span>
      </Link>
    </li>
  );

  const newNote = (
    <>
      <span aria-hidden className="flex h-7 w-11 items-center justify-center rounded-full bg-accent text-bg">
        <Plus size={19} strokeWidth={2.5} />
      </span>
      <span className="max-w-full truncate">{t("newNote")}</span>
    </>
  );

  return (
    <>
      <nav data-bottom-bar aria-label={t("label")} className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-bg pb-[env(safe-area-inset-bottom)] lg:hidden">
        <ul className="grid auto-cols-fr grid-flow-col">
          {link("/app", t("home"), Home, pathname === "/app")}
          {notes && link("/app/invoices", t("notes"), FileText, inside("/app/invoices") || inside("/app/nfe"))}
          {newNoteHref && <li><Link href={newNoteHref} className={cn(ITEM, "text-text-2")}>{newNote}</Link></li>}
          {canOpenPath("/app/customers", can) && link("/app/customers", t("customers"), Contact, inside("/app/customers"))}
          <li>
            <button type="button" aria-expanded={menuOpen} aria-controls="app-sidebar" onClick={onMenu} className={cn(ITEM, inside("/app/products") ? "font-semibold text-text" : "text-text-2")}>
              <Menu size={21} aria-hidden className={inside("/app/products") ? "text-accent" : "text-text-3"} />
              <span>{t("menu")}</span>
            </button>
          </li>
        </ul>
      </nav>
    </>
  );
}
