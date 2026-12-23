import type { ReactNode } from "react";
import { NoBreakTerms } from "@/lib/blog/inline";
import { cn } from "@/lib/utils";

export interface Column {
  key: string;
  title: string;
  /** A large value between the title and the text. */
  figure?: string;
  body: string | ReactNode;
}

const COLS = { 2: "sm:grid-cols-2", 3: "md:grid-cols-3", 4: "sm:grid-cols-2 lg:grid-cols-4" } as const;

/** Columns separated only by a top line, numbered when the order matters. */
export function Columns({ items, cols, tone = "dark", numbered = false, className }: { items: Column[]; cols: keyof typeof COLS; tone?: "dark" | "paper"; numbered?: boolean; className?: string }) {
  const paper = tone === "paper";
  const List = numbered ? "ol" : "ul";
  return (
    <List className={cn("grid gap-x-10", COLS[cols], className)}>
      {items.map((item, index) => (
        <li key={item.key} className={cn("flex min-w-0 flex-col gap-3 border-t py-6", paper ? "border-ink/15" : "border-border")}>
          {numbered && <span aria-hidden className="text-[44px] font-semibold leading-none tracking-[-0.04em] text-accent">{index + 1}</span>}
          <h3 className="text-balance text-[20px] font-semibold leading-snug tracking-[-0.01em]"><NoBreakTerms text={item.title} /></h3>
          {item.figure && <p className="whitespace-nowrap text-[clamp(36px,5vw,54px)] font-semibold leading-none tracking-[-0.04em] tabular-nums">{item.figure}</p>}
          <p className={cn("text-pretty text-[16px] leading-[1.55]", paper ? "text-ink-2" : "text-text-2")}>
            {typeof item.body === "string" ? <NoBreakTerms text={item.body} /> : item.body}
          </p>
        </li>
      ))}
    </List>
  );
}
