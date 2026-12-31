"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth";
import { activeTenant } from "@/lib/shared-plan";
import { useOfficeMode } from "@/lib/use-office-mode";
import { DeletionSection } from "@/components/settings/deletion-section";
import { OfficeModeCard } from "@/components/settings/office-mode-card";
import { WorkspaceNameCard } from "@/components/settings/workspace-name-card";

export default function WorkspaceSettingsPage() {
  const router = useRouter();
  const { can, session, tenantId } = useAuth();
  const isAdmin = can("settings.manage");
  const hasSomething = isAdmin || activeTenant(session)?.isOwner === true;
  const { settings: officeSettings, setSettings: setOfficeSettings } = useOfficeMode(isAdmin);

  useEffect(() => {
    if (!hasSomething) router.replace("/app/settings");
  }, [hasSomething, router]);
  if (!hasSomething) return null;

  return (
    <div className="flex max-w-[720px] flex-col gap-6">
      {isAdmin && <WorkspaceNameCard key={tenantId} />}
      {isAdmin && officeSettings && (officeSettings.proxyModeAvailable || officeSettings.proxyMode) && <OfficeModeCard settings={officeSettings} onChange={setOfficeSettings} />}
      <DeletionSection key={`deletion-${tenantId}`} target="workspace" />
    </div>
  );
}
