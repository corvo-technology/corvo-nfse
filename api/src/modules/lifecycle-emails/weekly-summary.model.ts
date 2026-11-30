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
/**
 * Every list in the e-mail is capped, so a workspace with hundreds of companies stays far below
 * the ~102KB where Gmail clips a message (and hides the footer with the unsubscribe link).
 * By kind of note: at most 3 rows. Customers: 3 (the repository limit). Attention: at most
 * 3 certificate lines plus one "+ N" line, and one line each for rejected, manual review, credits.
 */
export const MAX_COMPANY_ROWS = 5;
export const MAX_CERTIFICATE_LINES = 3;
export const MAX_MEI_LINES = 3;
/** Names come from users and may be long: they are cut before they reach the e-mail. */
export const MAX_NAME_LENGTH = 32;

export const shortName = (name: string): string =>
  name.length > MAX_NAME_LENGTH
    ? `${name.slice(0, MAX_NAME_LENGTH - 1).trimEnd()}…`
    : name;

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
  const ranked =
    companies.size > 1
      ? [...companies.entries()]
          .map(([companyId, totals]) => ({
            companyId,
            name: shortName(companyNames.get(companyId) ?? 'Empresa'),
            ...totals,
          }))
          .sort((a, b) => b.totalCents - a.totalCents)
      : [];
  // The top 5 by value, then one row that adds up all the others.
  const rest = ranked.slice(MAX_COMPANY_ROWS);
  const byCompany: WeekByCompany[] =
    rest.length === 0
      ? ranked
      : [
          ...ranked.slice(0, MAX_COMPANY_ROWS),
          {
            companyId: 'others',
            name: `+ ${rest.length} ${rest.length === 1 ? 'outra empresa' : 'outras empresas'}`,
            count: rest.reduce((sum, row) => sum + row.count, 0),
            totalCents: rest.reduce((sum, row) => sum + row.totalCents, 0),
          },
        ];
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
      /** São Paulo calendar days from today to the end day: 0 is today, negative is past. */
      days: number;
      /** The end instant is already behind us (it can still be "today"). */
      expired: boolean;
    }
  /** The certificates past the lines shown: "+ N certificados vencendo". */
  | { kind: 'certificates-more'; count: number }
  /** A MEI company close to (or past) the yearly limit; money in reais. */
  | {
      kind: 'mei';
      companyName: string;
      percent: number;
      revenue: number;
      limit: number;
    }
  /** The MEI companies past the lines shown: "+ N empresas MEI perto do teto". */
  | { kind: 'mei-more'; count: number }
  | { kind: 'credits'; remaining: number; weeksLeft: number | null };

/** The São Paulo calendar day of an instant, as a day number. */
const brtDay = (date: Date): number =>
  Math.floor((date.getTime() - 3 * 3_600_000) / DAY_MS);

/** Certificates ending within 30 days (or already ended), one item per company. */
export function certificateItems(
  certificates: ExpiringCertificate[],
  now: Date,
): AttentionItem[] {
  const due = certificates
    .map((cert) => ({
      companyName: shortName(cert.companyName),
      days: brtDay(cert.validUntil) - brtDay(now),
      expired: cert.validUntil.getTime() <= now.getTime(),
      at: cert.validUntil.getTime(),
    }))
    .filter((cert) => cert.days <= CERTIFICATE_WARNING_DAYS)
    // Expired and soonest first.
    .sort((a, b) => a.at - b.at)
    .map(({ at: _at, ...cert }) => cert);
  const shown = due
    .slice(0, MAX_CERTIFICATE_LINES)
    .map((cert): AttentionItem => ({ kind: 'certificate', ...cert }));
  return due.length > MAX_CERTIFICATE_LINES
    ? [
        ...shown,
        {
          kind: 'certificates-more',
          count: due.length - MAX_CERTIFICATE_LINES,
        },
      ]
    : shown;
}

export type MeiYearStatus = {
  companyName: string;
  status: 'ok' | 'near' | 'exceeded' | 'tolerance_exceeded';
  percentUsed: number;
  revenue: number;
  limit: number;
};

/** MEI companies at 80% of the yearly limit or more: the fullest first, 3 lines plus "+ N". */
export function meiItems(companies: MeiYearStatus[]): AttentionItem[] {
  const due = companies
    .filter((company) => company.status !== 'ok')
    .sort((a, b) => b.percentUsed - a.percentUsed);
  const shown = due.slice(0, MAX_MEI_LINES).map((company): AttentionItem => ({
    kind: 'mei',
    companyName: shortName(company.companyName),
    percent: Math.floor(company.percentUsed),
    revenue: company.revenue,
    limit: company.limit,
  }));
  return due.length > MAX_MEI_LINES
    ? [...shown, { kind: 'mei-more', count: due.length - MAX_MEI_LINES }]
    : shown;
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
  mei?: AttentionItem[];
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
    ...(input.mei ?? []),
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
