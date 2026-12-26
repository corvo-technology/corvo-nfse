"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { BUTTON_GREEN } from "@/components/site/ui";
import { useCookieConsent } from "@/lib/consent";
import { cn } from "@/lib/utils";

/**
 * Signup bar fixed at the bottom of small screens. It shows once the button marked
 * `data-signup-bar="after"` has scrolled out above the screen, and leaves while the button marked
 * `data-signup-bar="until"` or the footer is in view. While the cookie banner is open (no decision
 * stored) it never shows.
 */
export function SignupBar({ note, cta, href }: { note: string; cta: string; href: string }) {
  const consent = useCookieConsent();
  const [passedTop, setPassedTop] = useState(false);
  const [atEnd, setAtEnd] = useState(false);

  useEffect(() => {
    const top = document.querySelector('[data-signup-bar="after"]');
    const ends = [...document.querySelectorAll('[data-signup-bar="until"], footer')];
    if (!top || typeof IntersectionObserver === "undefined") return;
    const inView = new Set<Element>();
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.target === top) setPassedTop(!entry.isIntersecting && entry.boundingClientRect.top < 0);
        else if (entry.isIntersecting) inView.add(entry.target);
        else inView.delete(entry.target);
      }
      setAtEnd(inView.size > 0);
    });
    for (const element of [top, ...ends]) observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const shown = consent !== null && passedTop && !atEnd;

  return (
    <div
      data-testid="signup-bar"
      inert={!shown}
      className={cn(
        "fixed inset-x-0 bottom-0 z-40 border-t border-border bg-bg px-4 pb-[calc(12px+env(safe-area-inset-bottom))] pt-3 transition-[transform,visibility] duration-200 ease-out motion-reduce:transition-none md:hidden",
        shown ? "visible translate-y-0" : "invisible translate-y-full",
      )}
    >
      <div className="flex items-center justify-between gap-3">
        <p className="min-w-0 text-[14.5px] leading-snug text-text">{note}</p>
        <Link href={href} className={cn(BUTTON_GREEN, "min-h-[52px] shrink-0")}>{cta}</Link>
      </div>
    </div>
  );
}
