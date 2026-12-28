"use client";

import { useCallback, useState, type Ref } from "react";
import { Turnstile, type TurnstileHandle } from "@/components/turnstile";
import { cn } from "@/lib/utils";

/** The API's `LOGIN_TURNSTILE_ACTION`. */
export const LOGIN_TURNSTILE_ACTION = "login";
const SILENT_TIMEOUT_MS = 10_000;
/** A person ticking the box is not cut off by the silent limit. */
const INTERACTIVE_TIMEOUT_MS = 60_000;

/**
 * The login page's check. It lies over the button next to it, so nothing moves when Cloudflare
 * asks for a tick, and it takes no clicks the rest of the time.
 */
export function LoginHumanCheck({ siteKey, locale, lazy, ref }: { siteKey: string; locale: string; lazy?: boolean; ref: Ref<TurnstileHandle> }) {
  const [interactive, setInteractive] = useState(false);
  const onInteractive = useCallback((value: boolean) => setInteractive(value), []);
  return (
    <div className={cn("absolute inset-x-0 top-1/2 z-10 -translate-y-1/2", interactive ? "" : "pointer-events-none opacity-0")}>
      <Turnstile
        ref={ref}
        siteKey={siteKey}
        locale={locale}
        action={LOGIN_TURNSTILE_ACTION}
        timeoutMs={SILENT_TIMEOUT_MS}
        interactiveTimeoutMs={INTERACTIVE_TIMEOUT_MS}
        lazy={lazy}
        onInteractive={onInteractive}
      />
    </div>
  );
}
