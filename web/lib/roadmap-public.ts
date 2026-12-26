import type { BoardItem } from "@/components/roadmap/roadmap-board";

/** An item of the public roadmap: what `GET /v1/public/roadmap` sends (no author, no `likedByMe`). */
export type PublicRoadmapItem = Omit<BoardItem, "likedByMe">;

/** Last list that came back whole. If the API goes away, the page keeps showing it instead of an error. */
let lastGood: PublicRoadmapItem[] | null = null;

const STATUSES = new Set(["idea", "planned", "in_progress", "launched"]);

function parse(body: unknown): PublicRoadmapItem[] | null {
  const items = (body as { data?: { items?: unknown } } | null)?.data?.items;
  if (!Array.isArray(items)) return null;
  const parsed: PublicRoadmapItem[] = [];
  for (const raw of items) {
    const item = raw as Record<string, unknown>;
    if (typeof item?.id !== "string" || typeof item.status !== "string" || !STATUSES.has(item.status)) return null;
    if (typeof item.titlePt !== "string" || typeof item.descriptionPt !== "string" || typeof item.likes !== "number") return null;
    parsed.push({
      id: item.id,
      status: item.status as PublicRoadmapItem["status"],
      titlePt: item.titlePt,
      descriptionPt: item.descriptionPt,
      titleEn: typeof item.titleEn === "string" ? item.titleEn : null,
      descriptionEn: typeof item.descriptionEn === "string" ? item.descriptionEn : null,
      likes: item.likes,
      launchedAt: typeof item.launchedAt === "string" ? item.launchedAt : null,
    });
  }
  return parsed;
}

/**
 * Server-side read of `GET /v1/public/roadmap`, cached for about 60 seconds. Never throws: with the API
 * down it returns the last good list, and `null` only if none ever loaded (the page then says "unavailable").
 */
export async function fetchPublicRoadmap(): Promise<PublicRoadmapItem[] | null> {
  const configured = process.env.API_BASE_URL || (process.env.NODE_ENV !== "production" ? "http://localhost:3000" : undefined);
  if (!configured) return lastGood;
  try {
    const response = await fetch(new URL("/v1/public/roadmap", configured), {
      headers: { accept: "application/json" },
      next: { revalidate: 60 },
      signal: AbortSignal.timeout(3_000),
    } as RequestInit);
    if (!response.ok) return lastGood;
    const items = parse(await response.json());
    if (!items) return lastGood;
    lastGood = items;
    return items;
  } catch {
    return lastGood;
  }
}

/** Forget the remembered list (tests only). */
export function resetPublicRoadmapCache(): void {
  lastGood = null;
}

/** Titles of what is planned and in progress, in Portuguese or English, for llms.txt. */
export function roadmapTitles(items: PublicRoadmapItem[], locale: "en" | "pt"): { planned: string[]; inProgress: string[] } {
  const title = (item: PublicRoadmapItem) => (locale === "en" && item.titleEn ? item.titleEn : item.titlePt);
  return {
    planned: items.filter((item) => item.status === "planned").map(title),
    inProgress: items.filter((item) => item.status === "in_progress").map(title),
  };
}
