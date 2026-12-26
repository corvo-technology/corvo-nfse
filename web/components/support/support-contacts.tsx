"use client";

import type { AnchorHTMLAttributes } from "react";
import { HelpCircle, Mail, MessageCircle, Users } from "lucide-react";
import { useTranslations } from "next-intl";
import { useSupportContacts } from "@/lib/support-contacts-context";
import { hasSupportContacts } from "@/lib/support-contacts";
import { cn } from "@/lib/utils";

const EXTERNAL = { target: "_blank", rel: "noopener noreferrer" } as const;

function OwnerAvatar({ url }: { url: string | null }) {
  return (
    <span className="relative flex h-7 w-7 flex-none items-center justify-center rounded-full bg-[#232323] text-text-3">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {url ? <img src={url} alt="" className="h-7 w-7 rounded-full object-cover" referrerPolicy="no-referrer" /> : <HelpCircle size={15} aria-hidden />}
      <span aria-hidden className="absolute -bottom-0.5 -right-0.5 flex h-3.5 w-3.5 items-center justify-center rounded-full border-2 border-bg bg-[#25d366] text-black">
        <MessageCircle size={7} strokeWidth={3} />
      </span>
    </span>
  );
}

/** The options as a list of links, shared by the account menu and the sidebar. `itemProps` lets the menu mark them as menu items. */
export function SupportLinks({ onNavigate, className, itemClassName, itemProps }: { onNavigate?: () => void; className?: string; itemClassName?: string; itemProps?: AnchorHTMLAttributes<HTMLAnchorElement> }) {
  const t = useTranslations("Support");
  const c = useSupportContacts();
  const item = cn("flex min-h-11 items-center gap-3 rounded-[8px] px-3 text-[15px] text-text-2 transition-colors hover:bg-hover hover:text-text", itemClassName);
  const icon = "flex-none text-text-3";
  return (
    <ul className={cn("flex flex-col gap-0.5", className)}>
      {c.whatsappUrl && (
        <li role={itemProps?.role ? "none" : undefined}><a {...itemProps} href={c.whatsappUrl} {...EXTERNAL} onClick={onNavigate} className={item}>{c.avatarUrl ? <OwnerAvatar url={c.avatarUrl} /> : <MessageCircle size={19} aria-hidden className={icon} />}{t("whatsapp")}</a></li>
      )}
      {c.communityUrl && (
        <li role={itemProps?.role ? "none" : undefined}><a {...itemProps} href={c.communityUrl} {...EXTERNAL} onClick={onNavigate} className={item}><Users size={19} aria-hidden className={icon} />{t("group")}</a></li>
      )}
      {c.email && (
        <li role={itemProps?.role ? "none" : undefined}><a {...itemProps} href={`mailto:${c.email}`} onClick={onNavigate} className={item}><Mail size={19} aria-hidden className={icon} />{t("email")}</a></li>
      )}
    </ul>
  );
}

/** "Ajuda" entry for the sidebar (also the mobile drawer): same options, always visible. */
export function SidebarHelp({ onNavigate }: { onNavigate?: () => void }) {
  const t = useTranslations("Support");
  const c = useSupportContacts();
  if (!hasSupportContacts(c)) return null;
  return (
    <div className="flex flex-col gap-1">
      <p className="px-3 py-1 text-[13.5px] text-text-3">{t("help")}</p>
      <SupportLinks onNavigate={onNavigate} />
    </div>
  );
}
