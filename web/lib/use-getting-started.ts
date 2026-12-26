"use client";

import { useEffect, useState } from "react";
import { certificates, companies, invoices } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { readFlag, writeFlag } from "@/lib/onboarding-flags";
import { canOpenPath } from "@/lib/route-permissions";

interface Facts {
  scope: string;
  /** The account already has a note (or the reads failed): there is no first access to show. */
  hidden: boolean;
  company: { id: string; legalName: string; taxId: string } | null;
  hasCertificate: boolean;
  hasDps: boolean;
}
export type StepKey = "company" | "certificate" | "dps" | "invoice";
export interface GettingStartedStep {
  key: StepKey;
  done: boolean;
  /** Where to do it; null for who is not allowed to. */
  href: string | null;
}
export type GettingStarted =
  | { status: "loading" }
  | { status: "hidden" }
  | {
      status: "ready";
      done: number;
      steps: GettingStartedStep[];
      company: { legalName: string; taxId: string } | null;
      /** Marks numbering as done ("Nunca emiti"). */
      skipDps: () => void;
    };

/**
 * First access: only while the account has no note at all, in either environment. Four steps read from real
 * data (company, valid certificate, DPS numbering, first invoice). Hidden for who can do none of them, and
 * when any request fails (never shows wrong steps from partial data).
 */
export function useGettingStarted(): GettingStarted {
  const { can, tenantId, fiscalEnvironment } = useAuth();
  const allowed = can("nfse.companies.manage") || can("nfse.certificates.manage") || can("nfse.invoices.issue");
  const scope = `${tenantId}:${fiscalEnvironment}`;
  const [facts, setFacts] = useState<Facts | null>(null);
  const [skipped, setSkipped] = useState<string | null>(null);

  useEffect(() => {
    if (!tenantId || !allowed) return;
    const abort = new AbortController();
    const hidden: Facts = { scope, hidden: true, company: null, hasCertificate: false, hasDps: false };
    const publish = (next: Facts) => { if (!abort.signal.aborted) setFacts(next); };
    (async () => {
      // Notes first: an account that already issued needs nothing else from here.
      const notes = await Promise.all([invoices.hasAny("test", abort.signal), invoices.hasAny("live", abort.signal)]);
      if (notes.some(Boolean)) return publish(hidden);
      const page = await companies.list({ limit: 100 }, abort.signal);
      const items = [...page.items].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      const certificateFlags = await Promise.all(items.slice(0, 5).map((company) => certificates.list(company.id, { limit: 20 }, abort.signal).then((p) => p.items.some((c) => c.status === "active"))));
      const first = items[0];
      const hasDps = first ? await companies.dpsSequence(first.id, abort.signal).then((s) => s.lastNumber > 0) : false;
      publish({ scope, hidden: false, company: first ? { id: first.id, legalName: first.legalName, taxId: first.taxId } : null, hasCertificate: certificateFlags.some(Boolean), hasDps });
    })().catch(() => publish(hidden));
    return () => abort.abort();
  }, [tenantId, allowed, scope]);

  if (!allowed) return { status: "hidden" };
  const current = facts?.scope === scope ? facts : null;
  if (!current) return { status: "loading" };
  if (current.hidden) return { status: "hidden" };

  const { company } = current;
  const skipFlag = company ? (`dpsSkipped:${company.id}` as const) : null;
  const dpsSkipped = skipFlag !== null && (skipped === skipFlag || readFlag(tenantId!, skipFlag));
  const link = (permission: string, href: string) => (can(permission) && canOpenPath(href, can) ? href : null);
  const create = "/app/companies?new=1";
  const steps: GettingStartedStep[] = [
    { key: "company", done: company !== null, href: link("nfse.companies.manage", create) },
    { key: "certificate", done: current.hasCertificate, href: link("nfse.certificates.manage", company ? `/app/companies/${company.id}#certificado` : create) },
    { key: "dps", done: current.hasDps || dpsSkipped, href: link("nfse.companies.manage", company ? `/app/companies/${company.id}#numeracao` : create) },
    { key: "invoice", done: false, href: link("nfse.invoices.issue", "/app/invoices/new") },
  ];
  return {
    status: "ready",
    done: steps.filter((step) => step.done).length,
    steps,
    company,
    skipDps: () => { if (skipFlag) { writeFlag(tenantId!, skipFlag); setSkipped(skipFlag); } },
  };
}
