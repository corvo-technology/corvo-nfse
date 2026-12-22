"use client";

import { createContext, useContext } from "react";
import Link from "next/link";

const ReferralProgramContext = createContext(false);

/** Set by the public layout from the rules read on the server. */
export function ReferralProgramProvider({ enabled, children }: { enabled: boolean; children: React.ReactNode }) {
  return <ReferralProgramContext.Provider value={enabled}>{children}</ReferralProgramContext.Provider>;
}

/** A link that exists only while the program is on. */
export function ReferralProgramLink({ href, className, children }: { href: string; className?: string; children: React.ReactNode }) {
  if (!useContext(ReferralProgramContext)) return null;
  return <Link href={href} className={className}>{children}</Link>;
}
