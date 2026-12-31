import { cn } from "@/lib/utils";

/** From 80% of the limit the bar takes the warning colour. */
export const nearLimit = (used: number, total: number): boolean => total <= 0 || used / total >= 0.8;

export function UsageBar({ used, total, label, className }: { used: number; total: number; label: string; className?: string }) {
  const pct = total > 0 ? Math.min(100, Math.round((used / total) * 100)) : 100;
  return (
    <div role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={Math.min(used, total)} aria-label={label} className={cn("h-2 overflow-hidden rounded-full bg-track", className)}>
      <div className={cn("h-full rounded-full", nearLimit(used, total) ? "bg-warn" : "bg-accent")} style={{ width: `${pct}%` }} />
    </div>
  );
}
