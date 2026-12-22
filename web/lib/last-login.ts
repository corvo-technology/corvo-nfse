"use client";
import { useSyncExternalStore } from "react";

/** How this browser signed in last. Only the method name is stored, never who signed in. */
export type LoginMethod = "google" | "github" | "email";

// Survives logout on purpose: the login screen is where it is read.
const LAST_KEY = "corvo_last_login";
// A method tried in this tab, waiting for the session to confirm that it worked.
const PENDING_KEY = "corvo_pending_login";

function parse(value: string | null): LoginMethod | null {
  return value === "google" || value === "github" || value === "email" ? value : null;
}

export function markPendingLogin(method: LoginMethod): void {
  try {
    sessionStorage.setItem(PENDING_KEY, method);
  } catch {}
}

export function clearPendingLogin(): void {
  try {
    sessionStorage.removeItem(PENDING_KEY);
  } catch {}
}

export function rememberLogin(method: LoginMethod): void {
  clearPendingLogin();
  try {
    localStorage.setItem(LAST_KEY, method);
  } catch {}
}

/** Called once the session is known to be authenticated. */
export function promotePendingLogin(): void {
  try {
    const method = parse(sessionStorage.getItem(PENDING_KEY));
    if (method) rememberLogin(method);
  } catch {}
}

function snapshot(): LoginMethod | null {
  try {
    return parse(localStorage.getItem(LAST_KEY));
  } catch {
    return null;
  }
}

const subscribe = () => () => {};

/** null on the server and during hydration, so the markup always matches. */
export function useLastLogin(): LoginMethod | null {
  return useSyncExternalStore(subscribe, snapshot, () => null);
}
