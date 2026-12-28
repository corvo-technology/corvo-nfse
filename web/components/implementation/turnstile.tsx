"use client";

import { useCallback, useEffect, useImperativeHandle, useRef, type Ref } from "react";
import { TURNSTILE_ACTION } from "@/lib/implementation";

const SCRIPT_URL = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
/** Long enough for a person to tick the box, when Cloudflare asks for it. */
export const TOKEN_TIMEOUT_MS = 20_000;

interface TurnstileApi {
  render(element: HTMLElement, options: Record<string, unknown>): string;
  reset(id: string): void;
  remove(id: string): void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let loading: Promise<TurnstileApi> | null = null;

function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  loading ??= new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement("script");
    const fail = () => {
      // Forget the failure, so "try again" loads the script again.
      script.remove();
      loading = null;
      reject(new Error("turnstile unavailable"));
    };
    script.src = SCRIPT_URL;
    script.async = true;
    script.onload = () => (window.turnstile ? resolve(window.turnstile) : fail());
    script.onerror = fail;
    document.head.appendChild(script);
  });
  return loading;
}

export interface TurnstileHandle {
  /** The current proof, waiting for it when needed. `null` when none could be obtained. */
  token(): Promise<string | null>;
  /** A proof works once: ask for another after it was sent. */
  reset(): void;
}

/** Cloudflare Turnstile. It stays out of sight unless Cloudflare wants the person to do something. */
export function Turnstile({ siteKey, locale, ref }: { siteKey: string; locale: string; ref: Ref<TurnstileHandle> }) {
  const box = useRef<HTMLDivElement>(null);
  const widget = useRef<string | null>(null);
  const current = useRef<string | null>(null);
  const waiting = useRef<((token: string | null) => void)[]>([]);

  const settle = useCallback((token: string | null) => {
    current.current = token;
    waiting.current.splice(0).forEach((resolve) => resolve(token));
  }, []);

  const mount = useCallback(async () => {
    try {
      const api = await loadTurnstile();
      if (!box.current || widget.current !== null) return;
      widget.current = api.render(box.current, {
        sitekey: siteKey,
        action: TURNSTILE_ACTION,
        theme: "dark",
        size: "flexible",
        appearance: "interaction-only",
        language: locale === "pt" ? "pt-br" : "en",
        callback: (token: string) => settle(token),
        "expired-callback": () => { current.current = null; },
        "error-callback": () => settle(null),
      });
    } catch {
      settle(null);
    }
  }, [siteKey, locale, settle]);

  useEffect(() => {
    void mount();
    return () => {
      if (widget.current !== null) window.turnstile?.remove(widget.current);
      widget.current = null;
      current.current = null;
    };
  }, [mount]);

  useImperativeHandle(ref, () => ({
    token() {
      if (current.current) return Promise.resolve(current.current);
      return new Promise<string | null>((resolve) => {
        const timer = setTimeout(() => resolve(null), TOKEN_TIMEOUT_MS);
        waiting.current.push((token) => {
          clearTimeout(timer);
          resolve(token);
        });
        if (widget.current === null) void mount();
      });
    },
    reset() {
      current.current = null;
      if (widget.current !== null) window.turnstile?.reset(widget.current);
    },
  }), [mount]);

  return <div ref={box} className="empty:hidden" />;
}
