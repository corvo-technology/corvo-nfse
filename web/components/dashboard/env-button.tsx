"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { EnvSwitch, type FiscalEnv } from "@/components/dashboard/env-switch";

/** On phones: a button that names the current environment and opens the switch. */
export function EnvButton({ value, onChange, highlight }: { value: FiscalEnv; onChange: (env: FiscalEnv) => void; highlight?: boolean }) {
  const t = useTranslations("Topbar");
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return;
    panel.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
    const onDown = (event: MouseEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);

  return (
    <div
      ref={root}
      className="relative flex-none"
      onBlur={(event) => { if (event.relatedTarget && !root.current?.contains(event.relatedTarget as Node)) setOpen(false); }}
    >
      <button
        ref={trigger}
        type="button"
        onClick={() => setOpen((current) => !current)}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        aria-label={t("environmentButton", { env: t(value) })}
        data-env-state={value}
        className={cn(
          "flex h-11 cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-[14px] font-semibold",
          value === "live" ? "bg-[#17382d] text-[#7ff0c9]" : "bg-warn text-ink",
          highlight && "animate-pulse ring-2 ring-accent motion-reduce:animate-none"
        )}
      >
        {t(value)}
        <ChevronDown size={14} aria-hidden />
      </button>
      {open && (
        <div
          ref={panel}
          id={panelId}
          // A tap or Enter on an option closes; the arrow keys only move the choice.
          onClick={(event) => {
            if (!(event.target as HTMLElement).closest('[role="radio"]')) return;
            setOpen(false);
            trigger.current?.focus();
          }}
          className="absolute right-0 top-12 z-30 w-max rounded-[28px] border border-border bg-surface p-1.5 shadow-xl"
        >
          <EnvSwitch value={value} onChange={onChange} />
        </div>
      )}
    </div>
  );
}
