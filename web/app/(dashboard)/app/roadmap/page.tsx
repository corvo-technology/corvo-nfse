"use client";

import { useCallback, useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { RoadmapBoard, type BoardItem } from "@/components/roadmap/roadmap-board";
import { SuggestDialog } from "@/components/roadmap/suggest-dialog";
import { roadmap, type RoadmapSuggestion } from "@/lib/api";
import { useApiErrorText } from "@/lib/use-api-error";

export default function RoadmapPage() {
  const t = useTranslations("Roadmap");
  const apiError = useApiErrorText();
  const [items, setItems] = useState<BoardItem[]>([]);
  const [mine, setMine] = useState<RoadmapSuggestion[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [dialog, setDialog] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    roadmap.list(controller.signal).then(
      (board) => { setItems(board.items); setMine(board.mySuggestions); setLoading(false); },
      (e) => { if (!controller.signal.aborted) { setError(apiError(e, t("loadFailed"))); setLoading(false); } },
    );
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const patch = useCallback((id: string, change: (item: BoardItem) => BoardItem) => setItems((current) => current.map((item) => (item.id === id ? change(item) : item))), []);

  /** Optimistic: the heart flips at once; if the API refuses, it flips back and says why. */
  const toggleLike = useCallback(async (item: BoardItem) => {
    if (busy.has(item.id)) return;
    const wasLiked = item.likedByMe === true;
    setBusy((current) => new Set(current).add(item.id));
    setError(null);
    patch(item.id, (it) => ({ ...it, likedByMe: !wasLiked, likes: Math.max(0, it.likes + (wasLiked ? -1 : 1)) }));
    try {
      const result = await (wasLiked ? roadmap.unlike(item.id) : roadmap.like(item.id));
      patch(item.id, (it) => ({ ...it, likedByMe: result.likedByMe, likes: result.likes }));
    } catch (e) {
      patch(item.id, (it) => ({ ...it, likedByMe: wasLiked, likes: item.likes }));
      setError(apiError(e, t("likeFailed")));
    } finally {
      setBusy((current) => { const next = new Set(current); next.delete(item.id); return next; });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy, patch]);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t("title")}
        subtitle={t("subtitle")}
        actions={<Button onClick={() => setDialog(true)}><Plus size={15} aria-hidden />{t("suggest")}</Button>}
      />
      {error && <p role="alert" className="banner banner-danger">{error}</p>}
      {loading ? (
        <p role="status" className="text-[13.5px] text-text-3">…</p>
      ) : (
        <RoadmapBoard items={items} interactive onToggleLike={toggleLike} busyIds={busy} />
      )}
      <section aria-labelledby="roadmap-mine" className="flex flex-col gap-3">
        <h2 id="roadmap-mine" className="text-[16px] font-semibold text-text">{t("mine.title")}</h2>
        {mine.length === 0 ? (
          <p className="text-[13.5px] text-text-3">{t("mine.empty")}</p>
        ) : (
          <Card className="divide-y divide-border">
            {mine.map((s) => (
              <div key={s.id} className="flex items-center justify-between gap-3 px-4 py-3">
                <span className="min-w-0 break-words text-[14px] text-text">{s.title}</span>
                <Badge variant={s.status === "declined" ? "danger" : s.status === "pending" ? "warn" : s.status === "archived" ? "gray" : "accent"}>{t(`mine.status.${s.status}`)}</Badge>
              </div>
            ))}
          </Card>
        )}
      </section>
      <SuggestDialog open={dialog} onClose={() => setDialog(false)} onCreated={(created) => setMine((current) => [created, ...current])} />
    </div>
  );
}
