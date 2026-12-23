"use client";

import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface TabItem {
  id: string;
  label: string;
  /** Server-rendered content. */
  content: ReactNode;
}

/**
 * Accessible tabs (arrows, Home and End). Every panel stays in the HTML, stacked in the same grid
 * cell, so the height never jumps when the tab changes and the first panel shows without JavaScript.
 */
export function Tabs({ items, label, className, listClassName }: { items: TabItem[]; label: string; className?: string; listClassName?: string }) {
  const [active, setActive] = useState(0);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const base = useId();

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const last = items.length - 1;
    const next = { ArrowRight: active === last ? 0 : active + 1, ArrowLeft: active === 0 ? last : active - 1, Home: 0, End: last }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setActive(next);
    buttons.current[next]?.focus();
  };

  return (
    <div className={cn("min-w-0", className)}>
      <div role="tablist" aria-label={label} onKeyDown={onKeyDown} className={cn("flex gap-1 rounded-[10px] border border-border-strong bg-[#161616] p-1", listClassName)}>
        {items.map((item, index) => (
          <button
            key={item.id}
            ref={(node) => {
              buttons.current[index] = node;
            }}
            type="button"
            role="tab"
            id={`${base}-tab-${item.id}`}
            aria-controls={`${base}-panel-${item.id}`}
            aria-selected={index === active}
            tabIndex={index === active ? 0 : -1}
            onClick={() => setActive(index)}
            className={cn(
              "min-h-11 flex-1 cursor-pointer rounded-[7px] px-2 text-[14px] font-semibold leading-tight transition-colors sm:px-4",
              index === active ? "bg-[#ededec] text-[#0a0a0a]" : "text-text-2 hover:text-text",
            )}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div className="mt-4 grid grid-cols-[minmax(0,1fr)]">
        {items.map((item, index) => (
          <div
            key={item.id}
            role="tabpanel"
            id={`${base}-panel-${item.id}`}
            aria-labelledby={`${base}-tab-${item.id}`}
            className="min-w-0 [grid-area:1/1]"
            style={index === active ? undefined : { visibility: "hidden" }}
          >
            {item.content}
          </div>
        ))}
      </div>
    </div>
  );
}
