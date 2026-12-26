import type { ReactNode } from "react";
import { CorvoLogo } from "@/components/ui/corvo-logo";
import { NoBreakTerms } from "@/lib/blog/inline";
import { cn } from "@/lib/utils";
import { CONTAINER, H1, LEAD } from "@/components/site/ui";

/**
 * Two columns aligned at the bottom (they stack below 944px). The mirrored crow sits behind the
 * right column and leaves it by the top and the right. Stacked, it has its own room above the
 * right column, so it never covers the title.
 */
export function SiteHero({ title, lead, actions, note, aside, crow = true }: { title: ReactNode; lead: string; actions: ReactNode; note?: string; aside: ReactNode; crow?: boolean }) {
  return (
    <section className="overflow-x-clip px-6 pb-[104px] pt-14">
      <div className={cn(CONTAINER, "grid grid-cols-[repeat(auto-fit,minmax(min(420px,100%),1fr))] items-end gap-x-14 gap-y-8")}>
        <div className="relative z-10 min-w-0">
          <h1 className={H1}>{title}</h1>
          <p className={cn(LEAD, "mt-6 max-w-[500px] text-text-2")}><NoBreakTerms text={lead} /></p>
          <div className="mt-8 flex flex-wrap gap-3">{actions}</div>
          {note && <p className="mt-4 text-[14px] text-text-2"><NoBreakTerms text={note} /></p>}
        </div>
        <div className={cn("relative isolate min-w-0", crow && "pt-[36vw] min-[640px]:pt-[220px] min-[944px]:pt-[150px]")}>
          {crow && <CorvoLogo className="pointer-events-none absolute left-0 top-0 -z-10 h-auto w-[139%] -scale-x-100 min-[944px]:-top-[60px]" />}
          {aside}
        </div>
      </div>
    </section>
  );
}
