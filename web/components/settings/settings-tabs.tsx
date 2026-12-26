"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { useAuth } from "@/lib/auth";
import { useBillingEnabled } from "@/lib/deployment-config-context";
import { activeTenant } from "@/lib/shared-plan";
import { cn } from "@/lib/utils";

/** Section links of Configurações. Auditoria is for admins only; with one tab left there is nothing to switch. */
export function SettingsTabs() {
  const t = useTranslations("Settings.tabs");
  const { can, session } = useAuth();
  const billingEnabled = useBillingEnabled();
  const pathname = usePathname() ?? "";
  const section = pathname.startsWith("/app/settings/audit") ? "audit" : pathname.startsWith("/app/settings/usage") ? "usage" : "general";
  // "Uso" needs billing and an API that knows about plans shared between workspaces.
  const showUsage = billingEnabled && can("billing.view") && typeof activeTenant(session)?.sharesPlan === "boolean";

  const tabs = [
    { key: "general", href: "/app/settings", label: t("general") },
    ...(showUsage ? [{ key: "usage", href: "/app/settings/usage", label: t("usage") }] : []),
    ...(can("settings.manage") ? [{ key: "audit", href: "/app/settings/audit", label: t("audit") }] : []),
  ];
  if (tabs.length < 2) return null;

  return (
    <nav aria-label={t("label")} className="flex gap-1 border-b border-border">
      {tabs.map((tab) => (
        <Link
          key={tab.href}
          href={tab.href}
          aria-current={tab.key === section ? "page" : undefined}
          className={cn(
            "-mb-px flex min-h-11 items-center border-b-2 px-3 text-[13.5px] transition-colors",
            tab.key === section ? "border-accent text-text" : "border-transparent text-text-3 hover:text-text-2",
          )}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}
