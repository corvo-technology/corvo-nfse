"use client";

import { useCallback, useEffect, useState } from "react";
import { officeCertificates, type OfficeCertificate } from "@/lib/api";

/** The office (proxy) certificates of the workspace. `failed` is true when the list could not be read, so a screen never takes that for "none". */
export function useOfficeCertificates(enabled: boolean) {
  const [certificates, setCertificates] = useState<OfficeCertificate[]>([]);
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const abort = new AbortController();
    officeCertificates.list(abort.signal)
      .then((list) => { if (!abort.signal.aborted) { setCertificates(list); setFailed(false); } })
      .catch(() => { if (!abort.signal.aborted) setFailed(true); });
    return () => abort.abort();
  }, [enabled, revision]);
  const reload = useCallback(() => setRevision((value) => value + 1), []);
  return { certificates, failed, reload };
}
