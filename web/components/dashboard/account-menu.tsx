"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { BookOpen, ChevronDown, Languages, LogOut, User } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useAuth } from "@/lib/auth";
import { useSwitchLocale } from "@/components/locale-switcher";
import { SupportLinks } from "@/components/support/support-contacts";

const ITEM = "flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-[8px] px-3 text-left text-[15px] text-text-2 transition-colors hover:bg-hover hover:text-text focus-visible:bg-hover disabled:cursor-default disabled:opacity-60";

/** The person's menu on wide screens: language, documentation, support and, apart from the rest, sign out. */
export function AccountMenu({ onSignOut, busy }: { onSignOut: () => void; busy?: boolean }) {
  const t = useTranslations("Topbar");
  const tc = useTranslations("Common");
  const locale = useLocale();
  const switchLocale = useSwitchLocale();
  const { profile } = useAuth();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const menuId = useId();

  const name = profile?.name.trim() ?? "";
  const label = name.split(/\s+/)[0] || t("account");
  const initial = (name || profile?.email || "").charAt(0).toUpperCase();

  const items = () => Array.from(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
  const close = () => { setOpen(false); trigger.current?.focus(); };

  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const onDown = (event: MouseEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!open) {
      if (event.key === "ArrowDown") { event.preventDefault(); setOpen(true); }
      return;
    }
    if (event.key === "Escape") { event.preventDefault(); close(); return; }
    // Tab leaves the menu: focus goes back to the button first, so the browser moves on from there.
    if (event.key === "Tab") { close(); return; }
    const list = items();
    const index = list.indexOf(document.activeElement as HTMLElement);
    const next = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: list.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    list[(next + list.length) % list.length]?.focus();
  };

  const item = { role: "menuitem", tabIndex: -1 } as const;

  return (
    <div ref={root} className="relative" onKeyDown={onKeyDown}>
      <button
        ref={trigger}
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={t("accountMenu", { name: label })}
        className="flex h-11 min-w-11 cursor-pointer items-center gap-2 rounded-full pl-1 pr-2.5 text-[14px] text-text-2 transition-colors hover:bg-hover hover:text-text"
      >
        <span aria-hidden className="flex h-9 w-9 flex-none items-center justify-center rounded-full bg-[#232323] text-[14px] font-semibold text-text">
          {initial || <User size={17} />}
        </span>
        <span className="max-w-32 truncate">{label}</span>
        <ChevronDown size={14} aria-hidden className="flex-none" />
      </button>
      {open && (
        <div ref={menu} id={menuId} role="menu" aria-label={t("account")} className="absolute right-0 top-12 z-30 w-64 rounded-xl border border-border bg-surface p-1.5 shadow-xl">
          <button {...item} type="button" className={ITEM} onClick={() => { close(); switchLocale(); }}>
            <Languages size={19} aria-hidden className="flex-none text-text-3" />
            {t("switchLanguage")}
          </button>
          <Link {...item} href={`/${locale}/docs`} className={ITEM} onClick={() => setOpen(false)}>
            <BookOpen size={19} aria-hidden className="flex-none text-text-3" />
            {t("documentation")}
          </Link>
          <SupportLinks itemProps={item} onNavigate={() => setOpen(false)} />
          <div role="separator" className="my-1.5 border-t border-border" />
          <button {...item} type="button" disabled={busy} className={ITEM} onClick={() => { close(); onSignOut(); }}>
            <LogOut size={19} aria-hidden className="flex-none text-text-3" />
            {tc("signOut")}
          </button>
        </div>
      )}
    </div>
  );
}
