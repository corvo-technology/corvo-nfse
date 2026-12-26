"use client";

import Link from "next/link";
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight } from "lucide-react";
import { useTranslations } from "next-intl";
import { useAuth } from "@/lib/auth";
import { issuableKinds, NEW_NOTE_HREF } from "@/components/dashboard/new-invoice-menu";

/** "What did you sell?": the choice of the kind of note, asked in the words of the sale. */
export default function ChooseNotePage() {
  const t = useTranslations("Notes.choose");
  const { can } = useAuth();
  const router = useRouter();
  const kinds = issuableKinds(can);
  // With a single answer there is nothing to ask.
  const only = kinds.length === 1 ? NEW_NOTE_HREF[kinds[0]] : null;
  useEffect(() => {
    if (only) router.replace(only);
  }, [only, router]);
  if (only) return null;

  return (
    <div className="notes-screen mx-auto flex w-full max-w-[720px] flex-col gap-6">
      <h1 className="text-[26px] font-semibold leading-tight tracking-[-0.03em] text-text text-balance sm:text-[30px]">{t("title")}</h1>
      <ul className="flex flex-col gap-3">
        {kinds.map((kind) => (
          <li key={kind}>
            <Link href={NEW_NOTE_HREF[kind]} className="flex min-h-28 items-center gap-4 rounded-[12px] border border-border bg-[#101010] p-5 transition-colors hover:border-border-strong hover:bg-hover sm:p-6">
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="text-[19px] font-semibold text-text">{t(`${kind}.title`)}</span>
                <span className="text-[14.5px] text-text-2">{t(`${kind}.examples`)}</span>
                <span className="text-[13px] text-text-3">{t(`${kind}.note`)}</span>
              </span>
              <ArrowRight size={22} aria-hidden className="flex-none text-accent" />
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
