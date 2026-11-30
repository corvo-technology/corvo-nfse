/**
 * The yearly revenue limit of a MEI. Pure arithmetic, no I/O: money is handled in whole cents so
 * no sum or comparison touches a float.
 */

export type MeiLimitStatus = 'ok' | 'near' | 'exceeded' | 'tolerance_exceeded';

/** Share of the limit from which the MEI is told it is getting close. */
export const NEAR_PERCENT = 80;
/** Above the limit, up to this share, the MEI pays tax on the excess and becomes ME next year. */
export const TOLERANCE_PERCENT = 120;

export const MEI_LIMIT_EXCEEDED = 'MEI_LIMIT_EXCEEDED';
export const MEI_LIMIT_TOLERANCE_EXCEEDED = 'MEI_LIMIT_TOLERANCE_EXCEEDED';

export const toCents = (reais: number): number => Math.round(reais * 100);
export const fromCents = (cents: number): number => cents / 100;

/**
 * Months of `year` the company was open, counting the opening month in full. 12 when it opened
 * before the year, when the date is unknown, or when it says the company opened after the year
 * (nothing to size then: the full limit is used).
 */
export function monthsActive(
  openingDate: string | null | undefined,
  year: number,
): number {
  if (!openingDate || !/^\d{4}-\d{2}-\d{2}/.test(openingDate)) return 12;
  const openYear = Number(openingDate.slice(0, 4));
  const openMonth = Number(openingDate.slice(5, 7));
  if (openYear !== year || openMonth < 1 || openMonth > 12) return 12;
  return 12 - openMonth + 1;
}

export interface YearLimit {
  /** In whole cents. */
  limitCents: number;
  /** Up to 20% above the limit, in whole cents. */
  toleranceCents: number;
  /** True in the year the company opened: the limit is `annual / 12 x months open`. */
  proportional: boolean;
}

export function yearLimit(
  annualLimit: number,
  openingDate: string | null | undefined,
  year: number,
): YearLimit {
  const months = monthsActive(openingDate, year);
  const limitCents = Math.round((toCents(annualLimit) * months) / 12);
  return {
    limitCents,
    toleranceCents: Math.round((limitCents * TOLERANCE_PERCENT) / 100),
    proportional: months < 12,
  };
}

/** `near` from 80% of the limit, `exceeded` above 100%, `tolerance_exceeded` above 120%. */
export function statusOf(
  totalCents: number,
  limit: Pick<YearLimit, 'limitCents' | 'toleranceCents'>,
): MeiLimitStatus {
  if (totalCents > limit.toleranceCents) return 'tolerance_exceeded';
  if (totalCents > limit.limitCents) return 'exceeded';
  if (totalCents * 100 >= limit.limitCents * NEAR_PERCENT) return 'near';
  return 'ok';
}

export interface RevenueCents {
  corvo: number;
  portal: number;
  manual: number;
}

export interface MeiLimitFigures {
  year: number;
  limit: number;
  toleranceLimit: number;
  proportional: boolean;
  openingDate: string | null;
  revenue: { total: number; corvo: number; portal: number; manual: number };
  remaining: number;
  percentUsed: number;
  status: MeiLimitStatus;
}

export function figures(input: {
  year: number;
  annualLimit: number;
  openingDate: string | null;
  revenue: RevenueCents;
}): MeiLimitFigures {
  const limit = yearLimit(input.annualLimit, input.openingDate, input.year);
  const { corvo, portal, manual } = input.revenue;
  const total = corvo + portal + manual;
  return {
    year: input.year,
    limit: fromCents(limit.limitCents),
    toleranceLimit: fromCents(limit.toleranceCents),
    proportional: limit.proportional,
    openingDate: input.openingDate,
    revenue: {
      total: fromCents(total),
      corvo: fromCents(corvo),
      portal: fromCents(portal),
      manual: fromCents(manual),
    },
    remaining: fromCents(Math.max(0, limit.limitCents - total)),
    percentUsed:
      limit.limitCents > 0
        ? Math.round((total * 1000) / limit.limitCents) / 10
        : 0,
    status: statusOf(total, limit),
  };
}

export interface MeiWarning {
  code: typeof MEI_LIMIT_EXCEEDED | typeof MEI_LIMIT_TOLERANCE_EXCEEDED;
  message: string;
}

const brl = (cents: number, locale: 'pt-BR' | 'en-US'): string =>
  `R$ ${new Intl.NumberFormat(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(fromCents(cents))}`;

/**
 * The warning for a note of `noteCents` on top of the year so far, or null when the year stays
 * within the limit. Only the highest level is returned: past 120% the tolerance warning replaces
 * the plain one. It never blocks anything.
 */
export function warningForNote(input: {
  year: number;
  limit: YearLimit;
  revenueCents: number;
  noteCents: number;
}): MeiWarning | null {
  const projected = input.revenueCents + input.noteCents;
  const { limitCents, toleranceCents } = input.limit;
  if (projected <= limitCents) return null;
  const pt = (c: number) => brl(c, 'pt-BR');
  const en = (c: number) => brl(c, 'en-US');
  if (projected > toleranceCents)
    return {
      code: MEI_LIMIT_TOLERANCE_EXCEEDED,
      message:
        `Com esta nota o faturamento de ${input.year} chega a ${pt(projected)}, mais de 20% acima do teto do MEI (${pt(limitCents)}; tolerância até ${pt(toleranceCents)}). Passando disso, o MEI é excluído do regime desde janeiro. A nota pode ser emitida. / ` +
        `With this note the ${input.year} revenue reaches ${en(projected)}, more than 20% above the MEI limit (${en(limitCents)}; tolerance up to ${en(toleranceCents)}). Above that, the MEI is excluded retroactively to January. The note can still be issued.`,
    };
  return {
    code: MEI_LIMIT_EXCEEDED,
    message:
      `Com esta nota o faturamento de ${input.year} chega a ${pt(projected)} e passa do teto do MEI (${pt(limitCents)}). Até ${pt(toleranceCents)} o MEI paga imposto sobre o que passou e vira ME no ano seguinte. A nota pode ser emitida. / ` +
      `With this note the ${input.year} revenue reaches ${en(projected)} and passes the MEI limit (${en(limitCents)}). Up to ${en(toleranceCents)} the MEI pays tax on the excess and becomes ME next year. The note can still be issued.`,
  };
}

/** The sentence that goes with the figures: what is not counted and why. */
export const MEI_LIMIT_NOTE =
  'NF-e and NFC-e issued outside Corvo are only counted if you type them in as revenue billed outside Corvo: the SEFAZ has no way to list the notes a company issued elsewhere.';

/** `now` as the calendar year the limit is counted in (America/Sao_Paulo). */
export function currentYear(now: Date = new Date()): number {
  return Number(
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Sao_Paulo',
      year: 'numeric',
    }).format(now),
  );
}
