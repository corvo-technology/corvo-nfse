"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { useAuth } from "@/lib/auth";
import { setFiscalEnvironment } from "@/lib/api";
import { useSignOut } from "@/lib/use-sign-out";
import { CorvoLogo } from "@/components/ui/corvo-logo";
import { AccountMenu } from "@/components/dashboard/account-menu";
import { EnvButton } from "@/components/dashboard/env-button";
import { EnvSwitch, type FiscalEnv } from "@/components/dashboard/env-switch";
import { HIGHLIGHT_ENV_EVENT } from "@/components/onboarding/first-note-banner";
import { WorkspaceSwitcher } from "@/components/dashboard/workspace-switcher";

export function Topbar() {
  const t = useTranslations();
  const { switchTenant, fiscalEnvironment, switchFiscalEnvironment } = useAuth();
  const { signOut, busy: signingOut, failed: signOutFailed } = useSignOut();
  const [switchFailed, setSwitchFailed] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [highlightEnv, setHighlightEnv] = useState(false);

  // After the first test note the selector is pointed out for a few seconds.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onHighlight = () => { setHighlightEnv(true); clearTimeout(timer); timer = setTimeout(() => setHighlightEnv(false), 6000); };
    window.addEventListener(HIGHLIGHT_ENV_EVENT, onHighlight);
    return () => { window.removeEventListener(HIGHLIGHT_ENV_EVENT, onHighlight); clearTimeout(timer); };
  }, []);

  const handleTenant = async (tenantId: string) => {
    setSwitching(true); setSwitchFailed(false);
    try { await switchTenant(tenantId); }
    catch { setSwitchFailed(true); }
    finally { setSwitching(false); }
  };

  const handleEnvironment = (env: FiscalEnv) => {
    setHighlightEnv(false);
    setFiscalEnvironment(env);
    switchFiscalEnvironment(env);
    window.dispatchEvent(new CustomEvent("fiscal-environment-change", { detail: env }));
  };

  return (
    <header className="sticky top-0 z-20 flex h-16 flex-none items-center justify-between gap-2 border-b border-border bg-bg/80 px-3 backdrop-blur-md supports-[backdrop-filter]:bg-bg/70 sm:px-4 lg:px-8">
      <div className="flex min-w-0 items-center gap-1">
        <Link href="/app" aria-label={t("Common.brand")} className="flex h-11 w-11 flex-none items-center justify-center rounded-lg lg:hidden">
          <CorvoLogo size={18} variant="green" />
        </Link>
        <WorkspaceSwitcher disabled={switching || signingOut} onSwitch={(tenantId) => void handleTenant(tenantId)} />
      </div>

      <div className="flex flex-none items-center gap-3">
        {(switchFailed || signOutFailed) && (
          <span role="alert" className="absolute right-3 top-full mt-1 rounded-md border border-danger-border bg-danger-surface px-3 py-1.5 text-[13px] text-danger">
            {t("Session.actionFailed")}
          </span>
        )}
        <div className="hidden lg:block">
          <EnvSwitch value={fiscalEnvironment} onChange={handleEnvironment} highlight={highlightEnv} />
        </div>
        <div className="hidden lg:block">
          <AccountMenu busy={signingOut} onSignOut={() => void signOut()} />
        </div>
        <div className="lg:hidden">
          <EnvButton value={fiscalEnvironment} onChange={handleEnvironment} highlight={highlightEnv} />
        </div>
      </div>
    </header>
  );
}
