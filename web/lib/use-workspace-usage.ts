"use client";

import { useCallback, useEffect, useState } from "react";
import { workspaces, type WorkspaceUsage } from "./api";

export interface WorkspaceUsageState { data?: WorkspaceUsage; failed: boolean; reload: () => void }

/** GET /workspaces/usage, read only while `enabled`. */
export function useWorkspaceUsage(enabled: boolean): WorkspaceUsageState {
  const [state, setState] = useState<{ data?: WorkspaceUsage; failed: boolean }>({ failed: false });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const abort = new AbortController();
    workspaces.usage(abort.signal)
      .then((data) => { if (!abort.signal.aborted) setState({ data, failed: false }); })
      // A failed refresh keeps what is on screen.
      .catch(() => { if (!abort.signal.aborted) setState((current) => ({ data: current.data, failed: true })); });
    return () => abort.abort();
  }, [enabled, attempt]);
  const reload = useCallback(() => { setState((current) => ({ data: current.data, failed: false })); setAttempt((n) => n + 1); }, []);
  return { ...state, reload };
}
