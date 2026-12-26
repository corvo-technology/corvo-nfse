"use client";

import { useCallback, useEffect, useState } from "react";
import { tenantSettings, type TenantSettings } from "@/lib/api";

/**
 * The office-mode settings of the workspace. `settings` is null while loading or when the read failed:
 * everything office-related stays hidden then, so the dashboard looks the same as before the feature.
 */
export function useOfficeMode(enabled = true) {
  const [settings, setSettings] = useState<TenantSettings | null>(null);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const abort = new AbortController();
    tenantSettings.get(abort.signal).then((value) => { if (!abort.signal.aborted) setSettings(value); }).catch(() => { if (!abort.signal.aborted) setSettings(null); });
    return () => abort.abort();
  }, [revision, enabled]);
  const reload = useCallback(() => setRevision((value) => value + 1), []);
  return { settings, proxyMode: settings?.proxyMode === true, available: settings?.proxyModeAvailable === true, setSettings, reload };
}
