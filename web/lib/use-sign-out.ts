"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth";

/** Ends the session and goes to the login screen. `failed` is true when the server refused. */
export function useSignOut() {
  const router = useRouter();
  const { logout } = useAuth();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const signOut = async () => {
    if (busy) return;
    setBusy(true); setFailed(false);
    try { await logout(); router.replace("/login"); }
    catch { setFailed(true); }
    finally { setBusy(false); }
  };
  return { signOut, busy, failed };
}
