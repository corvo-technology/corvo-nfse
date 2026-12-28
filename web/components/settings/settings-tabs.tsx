"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { useAuth } from "@/lib/auth";
import { useBillingEnabled } from "@/lib/deployment-config-context";
import { activeTenant } from "@/lib/shared-plan";
import { cn } from "@/lib/utils";

/** Section links of Configurações: a tab with nothing for this person does not show, and a lone tab is no choice. */
export function SettingsTabs() {
  const t = useTranslations("Settings.tabs");
  const { can, session } = useAuth();
  const billingEnabled = useBillingEnabled();
  const pathname = usePathname() ?? "";
  const tenant = activeTenant(session);
  const showWorkspace = can("settings.manage") || tenant?.isOwner === true;
  // "Uso" needs billing and an API that knows about plans shared between workspaces.
  const showUsage = billingEnabled && can("billing.view") && typeof tenant?.sharesPlan === "boolean";

  const tabs = [
    { href: "/app/settings", label: t("general") },
    ...(showWorkspace ? [{ href: "/app/settings/workspace", label: t("workspace") }] : []),
    ...(showUsage ? [{ href: "/app/settings/usage", label: t("usage") }] : []),
    ...(can("settings.manage") ? [{ href: "/app/settings/audit", label: t("audit") }] : []),
  ];
  if (tabs.length < 2) return null;
  const current = tabs.find((tab, index) => index > 0 && pathname.startsWith(tab.href)) ?? tabs[0];

  return (
    <nav aria-label={t("label")} className="flex gap-1 border-b border-border">
      {tabs.map((tab) => (
        <Link
          key={tab.href}
          href={tab.href}
          aria-current={tab === current ? "page" : undefined}
          className={cn(
            "-mb-px flex min-h-11 min-w-11 items-center justify-center border-b-2 px-3 text-[13.5px] transition-colors",
            // The global border color in globals.css is unlayered, so these need `!` to apply.
            tab === current ? "border-accent! font-medium text-text" : "border-transparent! text-text-3 hover:text-text-2",
          )}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}
