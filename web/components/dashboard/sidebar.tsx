"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  Bot,
  Building2,
  CreditCard,
  FileText,
  KeyRound,
  BookOpen,
  Home,
  Languages,
  LogOut,
  Lightbulb,
  Plug,
  Settings,
  ShieldCheck,
  Users,
  Webhook,
  X,
  type LucideIcon,
  Contact,
  Box,
  Gift,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { useAuth } from "@/lib/auth";
import { canOpenPath } from "@/lib/route-permissions";
import { billing } from "@/lib/api";
import { useReferralMenu } from "@/lib/use-referral-menu";
import type { BillingPlan } from "@/lib/types";
import { useBillingEnabled, useDeploymentConfig } from "@/lib/deployment-config-context";
import { CorvoLogo } from "@/components/ui/corvo-logo";
import { NotesBalance } from "@/components/dashboard/notes-balance";
import { SidebarHelp } from "@/components/support/support-contacts";
import { useSwitchLocale } from "@/components/locale-switcher";
import { useSignOut } from "@/lib/use-sign-out";
import { useSharedPlan } from "@/lib/shared-plan";
import { useWorkspaceUsage } from "@/lib/use-workspace-usage";
import { LimitBalance } from "@/components/dashboard/notes-balance";

interface NavItem {
  key: string;
  href: string;
  icon: LucideIcon;
}

/** The menu, in groups. A group with nothing the member may open is left out, label and all. */
const navGroups: Array<{ label?: string; items: NavItem[] }> = [
  {
    items: [
      { key: "Sidebar.nav.overview", href: "/app", icon: Home },
      { key: "Sidebar.nav.invoices", href: "/app/invoices", icon: FileText },
      { key: "Sidebar.nav.customers", href: "/app/customers", icon: Contact },
      { key: "Sidebar.nav.products", href: "/app/products", icon: Box },
      { key: "Sidebar.nav.companies", href: "/app/companies", icon: Building2 },
      { key: "Sidebar.nav.integrations", href: "/app/integrations", icon: Plug },
    ],
  },
  {
    label: "Sidebar.developers",
    items: [
      { key: "Sidebar.nav.apiKeys", href: "/app/api-keys", icon: KeyRound },
      { key: "Sidebar.nav.webhooks", href: "/app/webhooks", icon: Webhook },
      { key: "Sidebar.nav.agents", href: "/app/agents", icon: Bot },
    ],
  },
  {
    label: "Sidebar.account",
    items: [
      { key: "Sidebar.nav.billing", href: "/app/billing", icon: CreditCard },
      { key: "Sidebar.nav.members", href: "/app/members", icon: Users },
      { key: "Sidebar.nav.referrals", href: "/app/referrals", icon: Gift },
      { key: "Sidebar.nav.settings", href: "/app/settings", icon: Settings },
    ],
  },
];

const navExtra: NavItem = { key: "Sidebar.nav.roadmap", href: "/app/roadmap", icon: Lightbulb };
const navAdmin: NavItem = { key: "Sidebar.nav.admin", href: "/app/admin", icon: ShieldCheck };

const ITEM = "group flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-[8px] px-3 text-left text-[15px] transition-colors disabled:cursor-default disabled:opacity-60";
const IDLE = "text-text-2 hover:bg-hover hover:text-text";

interface SidebarProps {
  activePath: string;
  open: boolean;
  onClose: () => void;
  closeButtonRef?: React.Ref<HTMLButtonElement>;
}

export function Sidebar({ activePath, open, onClose, closeButtonRef }: SidebarProps) {
  const t = useTranslations();
  const locale = useLocale();
  const switchLocale = useSwitchLocale();
  const { signOut, busy, failed } = useSignOut();
  const { can, tenantId, isPlatformAdmin } = useAuth();
  const [plan, setPlan] = useState<BillingPlan | null>(null);
  // `can` changes identity on every session refresh (e.g. each window focus);
  // depend on the boolean so the plan is not refetched each time.
  const billingEnabled = useBillingEnabled();
  const { deploymentMode } = useDeploymentConfig();
  const canViewBilling = billingEnabled && can("billing.view");
  const showReferrals = useReferralMenu(deploymentMode === "cloud");
  // On another workspace's plan, only what is left of this one's limit is shown.
  const shared = useSharedPlan();
  const usage = useWorkspaceUsage(canViewBilling && shared);

  useEffect(() => {
    let cancelled = false;
    if (!canViewBilling || shared) return;
    billing
      .plan()
      .then((p) => !cancelled && setPlan(p))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [canViewBilling, shared, tenantId]);

  const isActive = (href: string) => {
    if (href === "/app") return activePath === "/app";
    // NF-e and NFC-e pages keep their addresses and belong to the same item.
    if (href === "/app/invoices" && activePath.startsWith("/app/nfe")) return true;
    return activePath.startsWith(href);
  };

  const visible = ({ href }: NavItem) => {
    // Same table as the page guard: the menu never shows a page the member cannot open.
    if (!canOpenPath(href, can)) return false;
    if ((!billingEnabled || shared || plan?.shared) && href === "/app/billing") return false;
    // The roadmap exists only in the cloud.
    if (deploymentMode !== "cloud" && href === "/app/roadmap") return false;
    // Only with the program on, or for someone with money in it.
    if (!showReferrals && href === "/app/referrals") return false;
    return true;
  };

  const renderItem = ({ key, href, icon: Icon }: NavItem) => {
    const active = isActive(href);
    return (
      <li key={href}>
        <Link href={href} onClick={onClose} aria-current={active ? "page" : undefined} className={cn(ITEM, active ? "bg-[#1c1c1c] font-semibold text-white" : IDLE)}>
          <Icon size={19} aria-hidden className={cn("flex-none transition-colors", active ? "text-accent" : "text-text-3 group-hover:text-text-2")} />
          <span className="min-w-0 truncate">{t(key)}</span>
        </Link>
      </li>
    );
  };

  const extra = [navExtra, ...(isPlatformAdmin ? [navAdmin] : [])].filter(visible);

  return (
    <aside
      id="app-sidebar"
      className={cn(
        "fixed inset-y-0 left-0 z-50 flex w-[272px] max-w-[85vw] flex-col gap-4 border-r border-border bg-bg px-3 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3",
        "transition-[transform,visibility] duration-200 ease-out motion-reduce:transition-none",
        "lg:sticky lg:top-0 lg:z-30 lg:h-dvh lg:w-[232px] lg:max-w-none lg:translate-x-0 lg:visible",
        open ? "translate-x-0 visible" : "-translate-x-full invisible"
      )}
    >
      <div className="flex items-center justify-between px-2">
        <Link href="/app" onClick={onClose} className="flex min-h-11 items-center gap-2.5 rounded-md">
          <CorvoLogo size={16} variant="green" />
          <span className="text-[16px] font-semibold tracking-tight">{t("Common.brand")}</span>
        </Link>
        <button
          ref={closeButtonRef}
          type="button"
          onClick={onClose}
          aria-label={t("Common.closeMenu")}
          className="-mr-1 flex h-11 w-11 cursor-pointer items-center justify-center rounded-lg text-text-3 transition-colors hover:bg-white/5 hover:text-text lg:hidden"
        >
          <X size={18} aria-hidden />
        </button>
      </div>

      <nav aria-label={t("Common.mainNavigation")} className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto">
        {navGroups.map((group) => {
          const items = group.items.filter(visible);
          if (items.length === 0) return null;
          return (
            <div key={group.label ?? "main"} className="flex flex-col gap-1">
              {group.label && <p className="px-3 py-1 text-[13.5px] text-text-3">{t(group.label)}</p>}
              <ul aria-label={group.label ? t(group.label) : undefined} className="flex flex-col gap-0.5">{items.map(renderItem)}</ul>
            </div>
          );
        })}
        {!billingEnabled && <p className="px-3 text-[12.5px] text-text-3">{t("Sidebar.selfHosted")}</p>}
        {billingEnabled && !shared && plan && !plan.shared && <NotesBalance plan={plan} onNavigate={onClose} billingLink={can("billing.payments.view")} />}
        {billingEnabled && shared && usage.data?.role === "shared" && usage.data.monthlyLimit !== null && usage.data.remaining !== null && <LimitBalance left={usage.data.remaining} used={usage.data.used} limit={usage.data.monthlyLimit} />}
        <SidebarHelp onNavigate={onClose} />
        {extra.length > 0 && <ul className="flex flex-col gap-0.5">{extra.map(renderItem)}</ul>}

        {/* On wide screens these live in the account menu of the top bar. */}
        <ul className="flex flex-col gap-0.5 border-t border-border pt-3 lg:hidden">
          <li>
            <button type="button" className={cn(ITEM, IDLE)} onClick={switchLocale}>
              <Languages size={19} aria-hidden className="flex-none text-text-3" />
              {t("Topbar.switchLanguage")}
            </button>
          </li>
          <li>
            <Link href={`/${locale}/docs`} onClick={onClose} className={cn(ITEM, IDLE)}>
              <BookOpen size={19} aria-hidden className="flex-none text-text-3" />
              {t("Topbar.documentation")}
            </Link>
          </li>
          <li className="mt-1.5 border-t border-border pt-1.5">
            <button type="button" disabled={busy} className={cn(ITEM, IDLE)} onClick={() => void signOut()}>
              <LogOut size={19} aria-hidden className="flex-none text-text-3" />
              {t("Common.signOut")}
            </button>
            {failed && <p role="alert" className="px-3 py-1 text-[13px] text-danger">{t("Session.actionFailed")}</p>}
          </li>
        </ul>
      </nav>
    </aside>
  );
}
