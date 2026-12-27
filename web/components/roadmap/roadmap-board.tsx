import { Heart } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { cn } from "@/lib/utils";

export const BOARD_COLUMNS = ["idea", "planned", "in_progress", "launched"] as const;
export type BoardColumn = (typeof BOARD_COLUMNS)[number];

/** How many launches the Launched column shows before "See all". */
const LAUNCHED_VISIBLE = 3;

/** What the board needs of an item. `likedByMe` only exists for a logged-in member; the public page has none. */
export interface BoardItem {
  id: string;
  status: BoardColumn;
  titlePt: string;
  descriptionPt: string;
  titleEn: string | null;
  descriptionEn: string | null;
  likes: number;
  launchedAt: string | null;
  likedByMe?: boolean;
}

/** "dez 2026" / "Dec 2026": month and year of the launch, in UTC so the day never shifts it. */
export function launchMonth(iso: string, locale: string): string {
  const date = new Date(iso);
  const month = new Intl.DateTimeFormat(locale === "pt" ? "pt-BR" : "en-US", { month: "short", timeZone: "UTC" }).format(date).replace(/\.$/, "");
  return `${month} ${date.getUTCFullYear()}`;
}

interface RoadmapBoardProps {
  items: BoardItem[];
  /** True in the dashboard (the heart answers a click); false on the public site (read only). */
  interactive: boolean;
  onToggleLike?: (item: BoardItem) => void;
  /** Items whose like is being saved: the heart waits. */
  busyIds?: ReadonlySet<string>;
}

/**
 * The four columns of the roadmap, shared by the dashboard and the public site. It has no "use client" on purpose:
 * the public page renders it on the server (no messages shipped to the browser), the dashboard page (a client
 * component) pulls it into its own bundle.
 * Text is plain and rendered
 * as text (React escapes it): no markdown, no links. Each column keeps the order it received.
 */
export function RoadmapBoard({ items, interactive, onToggleLike, busyIds }: RoadmapBoardProps) {
  const t = useTranslations("Roadmap");
  const locale = useLocale();
  const english = locale === "en";

  const renderCard = (item: BoardItem) => {
    const title = english && item.titleEn ? item.titleEn : item.titlePt;
    const description = english && item.descriptionEn ? item.descriptionEn : item.descriptionPt;
    const launched = item.status === "launched";
    const liked = item.likedByMe === true;
    // The heart answers a click only in the dashboard and only while the item is open.
    const clickable = interactive && !launched && onToggleLike;
    const count = <span className="font-mono text-[12.5px] tabular-nums">{item.likes}</span>;
    return (
      <li key={item.id}>
        <article className="flex h-full flex-col gap-2 rounded-[10px] border border-border-strong bg-bg p-3.5">
          <h3 className="text-[14.5px] font-medium leading-snug text-text">{title}</h3>
          <p className="whitespace-pre-line break-words text-[13px] leading-relaxed text-text-3">{description}</p>
          <footer className="mt-1 flex items-center justify-between gap-2">
            {clickable ? (
              <button
                type="button"
                aria-pressed={liked}
                aria-label={t(liked ? "unlike" : "like", { title })}
                disabled={busyIds?.has(item.id)}
                onClick={() => onToggleLike(item)}
                className={cn(
                  "inline-flex min-h-8 items-center gap-1.5 rounded-full border px-2.5 transition-colors disabled:opacity-60",
                  liked ? "border-accent-border bg-accent-surface text-accent" : "border-border-strong text-text-3 hover:text-text",
                )}
              >
                <Heart size={14} aria-hidden fill={liked ? "currentColor" : "none"} />
                {count}
              </button>
            ) : (
              <span
                role="img"
                aria-label={t("likesCount", { count: item.likes })}
                className={cn("inline-flex min-h-8 items-center gap-1.5 px-1 text-text-4", liked && "text-accent")}
              >
                <Heart size={14} aria-hidden fill={liked ? "currentColor" : "none"} />
                {count}
              </span>
            )}
            {launched && item.launchedAt && (
              <span className="text-[12px] text-text-4">{t("launchedIn", { date: launchMonth(item.launchedAt, locale) })}</span>
            )}
          </footer>
        </article>
      </li>
    );
  };

  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
      {BOARD_COLUMNS.map((column) => {
        const cards = items.filter((item) => item.status === column);
        const headingId = `roadmap-col-${column}`;
        // Only Launched is cut: it is the column that grows forever. The API already sends it newest first.
        const visible = column === "launched" ? cards.slice(0, LAUNCHED_VISIBLE) : cards;
        const rest = cards.slice(visible.length);
        return (
          <section key={column} aria-labelledby={headingId} className="flex min-w-0 flex-col gap-3 rounded-[12px] border border-border bg-surface/40 p-3">
            <header className="flex items-center justify-between gap-2 px-1">
              <h2 id={headingId} className="text-[14px] font-semibold text-text">{t(`columns.${column}`)}</h2>
              <span aria-label={t("columnCount", { count: cards.length })} className="rounded-full border border-border-strong px-2 py-0.5 font-mono text-[11.5px] text-text-3">{cards.length}</span>
            </header>
            {cards.length === 0 ? (
              <p className="px-1 py-3 text-[13px] text-text-4">{t("emptyColumn")}</p>
            ) : (
              <>
                <ul className="flex flex-col gap-2.5">{visible.map(renderCard)}</ul>
                {rest.length > 0 && (
                  // Native disclosure: it opens without JavaScript and the hidden cards stay in the HTML.
                  // `order-last` keeps the button under the cards it reveals.
                  <details className="group flex flex-col">
                    <summary className="order-last mt-2.5 flex min-h-11 cursor-pointer list-none items-center justify-center rounded-[10px] border border-border-strong px-3 text-[13px] text-text-2 transition-colors hover:text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent md:min-h-9 [&::-webkit-details-marker]:hidden">
                      <span className="group-open:hidden">{t("showAll", { count: cards.length })}</span>
                      <span className="hidden group-open:inline">{t("showLess")}</span>
                    </summary>
                    <ul className="flex flex-col gap-2.5">{rest.map(renderCard)}</ul>
                  </details>
                )}
              </>
            )}
          </section>
        );
      })}
    </div>
  );
}
