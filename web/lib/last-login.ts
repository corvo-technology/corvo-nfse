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

let marks = 0;

export function markPendingLogin(method: LoginMethod): void {
  marks++;
  try {
    sessionStorage.setItem(PENDING_KEY, method);
  } catch {}
}

export function clearPendingLogin(): void {
  try {
    sessionStorage.removeItem(PENDING_KEY);
  } catch {}
}

/**
 * For a session check: the returned function drops an attempt that did not sign in (left with
 * "back"), unless a new one was started while the check was in flight.
 */
export function pendingLoginDiscarder(): () => void {
  const before = marks;
  return () => {
    if (marks === before) clearPendingLogin();
  };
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
