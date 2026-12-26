/** Brazil has no daylight saving time since 2019: São Paulo is always UTC-3. */
const BRT_OFFSET_MS = 3 * 3_600_000;
const DAY_MS = 24 * 3_600_000;

/** The instant the São Paulo day of `now` began. */
export function brtDayStart(now: Date): Date {
  const local = now.getTime() - BRT_OFFSET_MS;
  return new Date(local - (local % DAY_MS) + BRT_OFFSET_MS);
}

const WEEK_MS = 7 * DAY_MS;
const FRIDAY = 5;
const SEND_HOUR_MS = 16 * 3_600_000;

/**
 * The week of the weekly summary, in São Paulo time: [previous Friday 16:00, this Friday 16:00).
 * `end` is the latest Friday 16:00 at or before `now`, so the Friday-16:00 job, its catch-up and a
 * late rerun all see the same window. Windows run back to back: no note falls between two weeks
 * and none is counted twice (a note authorized on Friday after 16:00 belongs to the next summary).
 * The e-mail labels the week "sábado a sexta".
 * `key` (the closing Friday, "2026-11-27") is the ledger period: one e-mail per workspace per week.
 */
export function brtWeekWindow(now: Date): {
  start: Date;
  end: Date;
  key: string;
  previousStart: Date;
  firstDay: { day: number; month: number };
  lastDay: { day: number; month: number };
} {
  const local = now.getTime() - BRT_OFFSET_MS;
  const days = Math.floor(local / DAY_MS);
  // 1970-01-01 was a Thursday (4).
  const weekday = (days + 4) % 7;
  let back = (weekday - FRIDAY + 7) % 7;
  if (back === 0 && local - days * DAY_MS < SEND_HOUR_MS) back = 7;
  const endLocal = (days - back) * DAY_MS + SEND_HOUR_MS;
  const end = new Date(endLocal + BRT_OFFSET_MS);
  const start = new Date(end.getTime() - WEEK_MS);
  const friday = new Date(endLocal);
  const saturday = new Date(endLocal - 6 * DAY_MS);
  return {
    start,
    end,
    key: friday.toISOString().slice(0, 10),
    previousStart: new Date(start.getTime() - WEEK_MS),
    firstDay: { day: saturday.getUTCDate(), month: saturday.getUTCMonth() + 1 },
    lastDay: { day: friday.getUTCDate(), month: friday.getUTCMonth() + 1 },
  };
}

/** [start, end) of a São Paulo calendar month ("2026-10"), as instants. */
export function brtMonthWindow(month: string): { start: Date; end: Date } {
  const [year, mm] = month.split('-').map(Number);
  return {
    start: new Date(Date.UTC(year, mm - 1, 1) + BRT_OFFSET_MS),
    end: new Date(Date.UTC(year, mm, 1) + BRT_OFFSET_MS),
  };
}
