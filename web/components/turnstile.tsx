"use client";

import { useCallback, useEffect, useImperativeHandle, useRef, type Ref } from "react";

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

interface TurnstileProps {
  siteKey: string;
  locale: string;
  /** What the proof is for; the API refuses one solved for something else. */
  action: string;
  /** How long `token()` waits while Cloudflare has nothing to ask. */
  timeoutMs?: number;
  /** How long it waits once the person has a box to tick. Defaults to `timeoutMs`. */
  interactiveTimeoutMs?: number;
  /** Loads only when `token()` is first called, and leaves again on `reset()`. */
  lazy?: boolean;
  /** True while there is something for the person to do. */
  onInteractive?: (interactive: boolean) => void;
  className?: string;
  ref: Ref<TurnstileHandle>;
}

/** Cloudflare Turnstile. It stays out of sight unless Cloudflare wants the person to do something. */
export function Turnstile({ siteKey, locale, action, timeoutMs = TOKEN_TIMEOUT_MS, interactiveTimeoutMs = timeoutMs, lazy = false, onInteractive, className = "empty:hidden", ref }: TurnstileProps) {
  const box = useRef<HTMLDivElement>(null);
  const widget = useRef<string | null>(null);
  const current = useRef<string | null>(null);
  const waiting = useRef<{ settle(token: string | null): void; wait(ms: number): void }[]>([]);
  const interactive = useRef(false);
  const notify = useRef(onInteractive);
  useEffect(() => { notify.current = onInteractive; }, [onInteractive]);

  const settle = useCallback((token: string | null) => {
    current.current = token;
    waiting.current.splice(0).forEach((waiter) => waiter.settle(token));
  }, []);

  const setInteractive = useCallback((value: boolean) => {
    interactive.current = value;
    notify.current?.(value);
  }, []);

  const mount = useCallback(async () => {
    try {
      const api = await loadTurnstile();
      if (!box.current || widget.current !== null) return;
      widget.current = api.render(box.current, {
        sitekey: siteKey,
        action,
        theme: "dark",
        size: "flexible",
        appearance: "interaction-only",
        language: locale === "pt" ? "pt-br" : "en",
        callback: (token: string) => { setInteractive(false); settle(token); },
        "expired-callback": () => { current.current = null; },
        "error-callback": () => settle(null),
        "before-interactive-callback": () => {
          setInteractive(true);
          waiting.current.forEach((waiter) => waiter.wait(interactiveTimeoutMs));
        },
        "after-interactive-callback": () => setInteractive(false),
      });
    } catch {
      settle(null);
    }
  }, [siteKey, locale, action, interactiveTimeoutMs, settle, setInteractive]);

  const unmount = useCallback(() => {
    if (widget.current !== null) window.turnstile?.remove(widget.current);
    widget.current = null;
    current.current = null;
    if (interactive.current) setInteractive(false);
  }, [setInteractive]);

  useEffect(() => {
    if (!lazy) void mount();
    return unmount;
  }, [lazy, mount, unmount]);

  useImperativeHandle(ref, () => ({
    token() {
      if (current.current) return Promise.resolve(current.current);
      return new Promise<string | null>((resolve) => {
        let timer: ReturnType<typeof setTimeout>;
        const wait = (ms: number) => {
          clearTimeout(timer);
          timer = setTimeout(() => resolve(null), ms);
        };
        wait(interactive.current ? interactiveTimeoutMs : timeoutMs);
        waiting.current.push({ wait, settle: (token) => { clearTimeout(timer); resolve(token); } });
        if (widget.current === null) void mount();
      });
    },
    reset() {
      current.current = null;
      if (lazy) return unmount();
      if (widget.current !== null) window.turnstile?.reset(widget.current);
    },
  }), [mount, unmount, lazy, timeoutMs, interactiveTimeoutMs]);

  return <div ref={box} className={className} />;
}
