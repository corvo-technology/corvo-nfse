"use client";

import { useState } from "react";

/** Copies the address or command beside it. The result is announced to screen readers. */
export function CopyButton({ value, label, copy, copied }: { value: string; label: string; copy: string; copied: string }) {
  const [done, setDone] = useState(false);
  const onClick = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setDone(true);
      setTimeout(() => setDone(false), 2000);
    } catch {
      // Clipboard can be blocked; the text stays selectable on the page.
    }
  };
  return (
    <>
      <button type="button" aria-label={label} onClick={() => void onClick()} className="min-h-11 shrink-0 cursor-pointer rounded-[6px] border border-[#3a3a3a] px-4 text-[14px] font-semibold text-text transition-colors hover:bg-white/[0.05]">
        {done ? copied : copy}
      </button>
      <span role="status" className="sr-only">{done ? copied : ""}</span>
    </>
  );
}
