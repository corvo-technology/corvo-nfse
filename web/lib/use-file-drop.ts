"use client";

import { useEffect, useRef, useState } from "react";

const isFileDrag = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes("Files");

/** The whole page takes a dropped file. Returns true while a file is over the window. */
export function useFileDrop(onFile: (file: File | null) => void): boolean {
  const [dragging, setDragging] = useState(false);
  const callback = useRef(onFile);
  useEffect(() => { callback.current = onFile; });
  useEffect(() => {
    let depth = 0;
    const enter = (event: DragEvent) => { if (!isFileDrag(event)) return; depth += 1; setDragging(true); };
    const leave = (event: DragEvent) => { if (!isFileDrag(event)) return; depth = Math.max(0, depth - 1); if (depth === 0) setDragging(false); };
    const over = (event: DragEvent) => { if (isFileDrag(event)) event.preventDefault(); };
    const drop = (event: DragEvent) => {
      if (!isFileDrag(event)) return;
      event.preventDefault(); depth = 0; setDragging(false);
      callback.current(event.dataTransfer?.files?.[0] ?? null);
    };
    window.addEventListener("dragenter", enter); window.addEventListener("dragleave", leave);
    window.addEventListener("dragover", over); window.addEventListener("drop", drop);
    return () => { window.removeEventListener("dragenter", enter); window.removeEventListener("dragleave", leave); window.removeEventListener("dragover", over); window.removeEventListener("drop", drop); };
  }, []);
  return dragging;
}
