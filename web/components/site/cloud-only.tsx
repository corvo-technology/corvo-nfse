"use client";

import { createContext, useContext } from "react";
import Link from "next/link";

const CloudContext = createContext(false);

/** Set by the public layout from the instance config: false on a self-hosted install, or while unknown. */
export function CloudProvider({ cloud, children }: { cloud: boolean; children: React.ReactNode }) {
  return <CloudContext.Provider value={cloud}>{children}</CloudContext.Provider>;
}

/** A link to a page that only the cloud has. */
export function CloudLink({ href, className, children }: { href: string; className?: string; children: React.ReactNode }) {
  if (!useContext(CloudContext)) return null;
  return <Link href={href} className={className}>{children}</Link>;
}
