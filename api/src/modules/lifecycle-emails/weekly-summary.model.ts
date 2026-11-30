import type {
  DocumentType,
  ExpiringCertificate,
  IssuedRow,
} from './infra/weekly-stats.repository';

/** A certificate this close to its end (or already past it) is worth a line in "Pede atenção". */
export const CERTIFICATE_WARNING_DAYS = 30;
/** Credits are "running out" at this share of the plan, or at this many notes, whichever is more. */
const CREDITS_LOW_SHARE = 0.2;
const CREDITS_LOW_FLOOR = 5;
/** A forecast further away than this many weeks says nothing useful. */
const FORECAST_MAX_WEEKS = 8;
const DAY_MS = 86_400_000;

export const TYPE_LABEL: Record<DocumentType, string> = {
  nfse: 'NFS-e',
  nfe: 'NF-e',
  nfce: 'NFC-e',
};
const TYPE_ORDER: DocumentType[] = ['nfse', 'nfe', 'nfce'];

export type WeekTotals = { count: number; totalCents: number };

export type WeekByType = WeekTotals & { type: DocumentType };
export type WeekByCompany = WeekTotals & { companyId: string; name: string };

export type WeekIssued = WeekTotals & {
  byType: WeekByType[];
  /** Left empty unless the workspace issued from more than one company. */
  byCompany: WeekByCompany[];
};

/** Adds up the rows of the week: totals, by kind of note (only kinds with notes) and by company. */
export function summarizeIssued(
  rows: IssuedRow[],
  companyNames: Map<string, string>,
): WeekIssued {
  const count = rows.reduce((sum, row) => sum + row.count, 0);
  const totalCents = rows.reduce((sum, row) => sum + row.totalCents, 0);
  const byType = TYPE_ORDER.flatMap((type): WeekByType[] => {
    const own = rows.filter((row) => row.type === type && row.count > 0);
    return own.length === 0
      ? []
      : [
          {
            type,
            count: own.reduce((sum, row) => sum + row.count, 0),
            totalCents: own.reduce((sum, row) => sum + row.totalCents, 0),
          },
        ];
  });
  const companies = new Map<string, WeekTotals>();
  for (const row of rows) {
    if (row.count === 0) continue;
    const current = companies.get(row.companyId) ?? {
      count: 0,
      totalCents: 0,
    };
    companies.set(row.companyId, {
      count: current.count + row.count,
      totalCents: current.totalCents + row.totalCents,
    });
  }
  const byCompany =
    companies.size > 1
      ? [...companies.entries()]
          .map(([companyId, totals]) => ({
            companyId,
            name: companyNames.get(companyId) ?? 'Empresa',
            ...totals,
          }))
          .sort((a, b) => b.totalCents - a.totalCents)
      : [];
  return { count, totalCents, byType, byCompany };
}

export type Change =
  /** Nothing to compare: both weeks are empty. */
  | { kind: 'none' }
  /** The previous week had none, this one has: no percentage exists. */
  | { kind: 'new' }
  | { kind: 'flat' }
  | { kind: 'up'; percent: number }
  | { kind: 'down'; percent: number };

/** This week against the previous one. A previous week of zero never divides. */
export function changeBetween(current: number, previous: number): Change {
  if (previous <= 0) return current > 0 ? { kind: 'new' } : { kind: 'none' };
  const percent = Math.round(((current - previous) / previous) * 100);
  if (percent === 0) return { kind: 'flat' };
  return percent > 0
    ? { kind: 'up', percent }
    : { kind: 'down', percent: Math.abs(percent) };
}

export type AttentionItem =
  | { kind: 'rejected'; count: number }
  | { kind: 'manual-review'; count: number }
  | {
      kind: 'certificate';
      companyName: string;
      /** Days left; 0 or less means it already ended. */
      days: number;
    }
  | { kind: 'credits'; remaining: number; weeksLeft: number | null };

/** Certificates ending within 30 days (or already ended), one item per company. */
export function certificateItems(
  certificates: ExpiringCertificate[],
  now: Date,
): AttentionItem[] {
  return certificates.flatMap((cert): AttentionItem[] => {
    const days = Math.ceil(
      (cert.validUntil.getTime() - now.getTime()) / DAY_MS,
    );
    return days <= CERTIFICATE_WARNING_DAYS
      ? [{ kind: 'certificate', companyName: cert.companyName, days }]
      : [];
  });
}

/**
 * The credits line, only when the notes are running out. `included` is what the plan gives a
 * period (0 for an account with no plan, only loose notes). `perDay` is the recent pace, null
 * without enough history; the forecast is left out when it is missing or too far away.
 */
export function creditsItem(input: {
  included: number;
  remaining: number;
  perDay: number | null;
}): AttentionItem | null {
  const usesCredits = input.included > 0 || input.remaining > 0;
  if (!usesCredits) return null;
  const low = Math.max(
    CREDITS_LOW_FLOOR,
    Math.ceil(input.included * CREDITS_LOW_SHARE),
  );
  if (input.remaining > low) return null;
  // No plan and nothing left: there is no "running out" to report, the account does not use credits.
  if (input.included <= 0 && input.remaining <= 0) return null;
  let weeksLeft: number | null = null;
  if (input.perDay && input.perDay > 0 && input.remaining > 0) {
    const weeks = Math.ceil(input.remaining / (input.perDay * 7));
    if (weeks <= FORECAST_MAX_WEEKS) weeksLeft = Math.max(weeks, 1);
  }
  return { kind: 'credits', remaining: input.remaining, weeksLeft };
}

/** "Pede atenção": only what applies, in the order of urgency. Empty means the section is hidden. */
export function attentionItems(input: {
  rejected: number;
  manualReview: number;
  certificates: AttentionItem[];
  credits: AttentionItem | null;
}): AttentionItem[] {
  return [
    ...(input.rejected > 0
      ? [{ kind: 'rejected' as const, count: input.rejected }]
      : []),
    ...(input.manualReview > 0
      ? [{ kind: 'manual-review' as const, count: input.manualReview }]
      : []),
    ...input.certificates,
    ...(input.credits ? [input.credits] : []),
  ];
}

/**
 * Every workspace gets the weekly e-mail. A week with live notes gets the full version; a week
 * without any gets the short one (no numbers table), still with the "Pede atenção" items if any.
 */
export function weeklyVersion(liveCount: number): 'full' | 'short' {
  return liveCount > 0 ? 'full' : 'short';
}
