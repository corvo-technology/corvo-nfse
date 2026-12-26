"use client";

import Link from "next/link";
import { useState } from "react";
import { TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";

export interface AttentionItem {
  key: string;
  title: string;
  text: string | null;
  /** The one button of the row; null for who cannot act on it. */
  action: { label: string; href: string; name?: string } | null;
}

const VISIBLE = 3;

/** "Precisa de você": every warning of the home screen in one card. Renders nothing when there is none. */
export function AttentionCard({ items }: { items: AttentionItem[] }) {
  const t = useTranslations("AppHome.attention");
  const [all, setAll] = useState(false);
  if (items.length === 0) return null;
  const rows = all ? items : items.slice(0, VISIBLE);

  return (
    <section aria-labelledby="attention-title" className="dash-in overflow-hidden rounded-[12px] border border-[#5a3a2e]! bg-[#17110e]">
      <h2 id="attention-title" className="flex items-center gap-2 px-4 pt-4 pb-1 text-[15px] font-semibold text-[#eda184] sm:px-5">
        <TriangleAlert size={17} aria-hidden />
        {t("title")}
      </h2>
      <ul>
        {rows.map((item) => (
          <li key={item.key} className="flex flex-col gap-3 border-t border-[#5a3a2e]/60! px-4 py-3.5 first:border-t-0 sm:flex-row sm:items-center sm:justify-between sm:gap-5 sm:px-5">
            <div className="min-w-0">
              <p className="break-words text-[15px] font-medium text-text">{item.title}</p>
              {item.text && <p className="mt-0.5 line-clamp-3 break-words text-[13.5px] text-text-2">{item.text}</p>}
            </div>
            {item.action && (
              <Link href={item.action.href} aria-label={item.action.name} className="btn min-h-11 flex-none border border-[#5a3a2e]! text-[14px] text-text hover:bg-white/5 max-sm:w-full">
                {item.action.label}
              </Link>
            )}
          </li>
        ))}
      </ul>
      {!all && items.length > VISIBLE && (
        <button type="button" onClick={() => setAll(true)} className="flex min-h-11 w-full cursor-pointer items-center justify-center border-t border-[#5a3a2e]/60! text-[14px] font-medium text-[#eda184] hover:bg-white/5">
          {t("viewAll")}
        </button>
      )}
    </section>
  );
}
