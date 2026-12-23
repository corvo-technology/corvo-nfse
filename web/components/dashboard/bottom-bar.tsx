"use client";

import Link from "next/link";
import { useState } from "react";
import { Contact, FileText, Home, Menu, Plus, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { useAuth } from "@/lib/auth";
import { canOpenPath } from "@/lib/route-permissions";
import { Modal } from "@/components/ui/modal";
import { useNewInvoiceOptions } from "@/components/dashboard/new-invoice-menu";

/** The issuing screens have a bar of their own. */
const HIDDEN_ON = ["/app/invoices/new", "/app/nfe/new"];

const ITEM = "flex min-h-14 w-full min-w-0 cursor-pointer flex-col items-center justify-center gap-1 px-1 text-[12.5px] leading-tight transition-colors";

/** Fixed navigation for phones: the four most used places and the full menu. */
export function BottomBar({ pathname, menuOpen, onMenu }: { pathname: string; menuOpen: boolean; onMenu: () => void }) {
  const t = useTranslations("BottomBar");
  const overview = useTranslations("Overview");
  const { can } = useAuth();
  const options = useNewInvoiceOptions();
  const [choosing, setChoosing] = useState(false);

  if (HIDDEN_ON.includes(pathname)) return null;

  const notes = ["/app/invoices", "/app/nfe"].find((href) => canOpenPath(href, can));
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
          {notes && link(notes, t("notes"), FileText, inside("/app/invoices") || inside("/app/nfe"))}
          {options.length === 1 && <li><Link href={options[0].href} className={cn(ITEM, "text-text-2")}>{newNote}</Link></li>}
          {options.length > 1 && (
            <li>
              <button type="button" aria-haspopup="dialog" aria-expanded={choosing} onClick={() => setChoosing(true)} className={cn(ITEM, "text-text-2")}>{newNote}</button>
            </li>
          )}
          {canOpenPath("/app/customers", can) && link("/app/customers", t("customers"), Contact, inside("/app/customers"))}
          <li>
            <button type="button" aria-expanded={menuOpen} aria-controls="app-sidebar" onClick={onMenu} className={cn(ITEM, "text-text-2")}>
              <Menu size={21} aria-hidden className="text-text-3" />
              <span>{t("menu")}</span>
            </button>
          </li>
        </ul>
      </nav>
      <Modal open={choosing} onClose={() => setChoosing(false)} title={overview("newChoose")}>
        <ul className="flex flex-col gap-1">
          {options.map((option) => (
            <li key={option.href}>
              <Link href={option.href} onClick={() => setChoosing(false)} className="flex min-h-12 items-center rounded-[8px] px-3 text-[15px] text-text transition-colors hover:bg-hover">
                {option.label}
              </Link>
            </li>
          ))}
        </ul>
      </Modal>
    </>
  );
}
