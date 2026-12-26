"use client";

import { useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

/** The menu below the desktop width: a disclosure button; Escape, a link or a new page closes it. */
export function MobileMenu({ openLabel, closeLabel, children }: { openLabel: string; closeLabel: string; children: ReactNode }) {
  const pathname = usePathname();
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn !== null && openOn === (pathname ?? "");

  return (
    <div
      className="lg:hidden"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !open) return;
        setOpenOn(null);
        event.currentTarget.querySelector("button")?.focus();
      }}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls="site-menu"
        aria-label={open ? closeLabel : openLabel}
        onClick={() => setOpenOn(open ? null : (pathname ?? ""))}
        className="flex h-11 w-11 cursor-pointer flex-col items-center justify-center gap-1.5 rounded-[6px] border border-[#3a3a3a]"
      >
        <span aria-hidden className={cn("h-[1.5px] w-5 bg-text transition-transform", open && "translate-y-[3.75px] rotate-45")} />
        <span aria-hidden className={cn("h-[1.5px] w-5 bg-text transition-transform", open && "-translate-y-[3.75px] -rotate-45")} />
      </button>
      <div
        id="site-menu"
        hidden={!open}
        onClick={(event) => {
          if ((event.target as Element).closest("a")) setOpenOn(null);
        }}
        className="absolute left-0 right-0 top-full max-h-[calc(100dvh-100%)] overflow-y-auto border-b border-border bg-bg px-6 pb-6"
      >
        {children}
      </div>
    </div>
  );
}
