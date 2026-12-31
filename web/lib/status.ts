/**
 * Server-only data of the public status page: the outside measurements (UptimeRobot) and what the API
 * observed about the government systems. Both answers are untrusted: they are validated here, and no
 * text that comes from them is ever shown.
 */

const MONITORS_URL = "https://stats.uptimerobot.com/api/getMonitorList/SNRB0e6rFn?page=1";
/** The only monitors of the list that are read, by exact name. */
const MONITOR_NAMES = { api: "Corvo API", dashboard: "Corvo Painel", emission: "Corvo Emissão" } as const;

export type ServiceId = keyof typeof MONITOR_NAMES;
export const SERVICE_IDS = Object.keys(MONITOR_NAMES) as ServiceId[];

export const DESKTOP_DAYS = 90;
export const MOBILE_DAYS = 30;
/** Fewer measured days than this and a percentage would say too little. */
export const MIN_DAYS_FOR_PERCENTAGE = 7;
/** A day at or above this uptime had a short failure (about 14 minutes at most). */
const SHORT_FAILURE_FROM = 99_000;
const FULL = 100_000;

const CACHE_MS = 60_000;
const TIMEOUT_MS = 3_000;
const MAX_BODY = 2_000_000;

export interface Day {
  date: string;
  /** Uptime in thousandths of a percent (100% = 100000); null when the day was not measured. */
  uptime: number | null;
}

export interface Monitor {
  up: boolean;
  days: Day[];
}

export interface Measurements {
  /** When this was read, in epoch milliseconds. */
  readAt: number;
  /** null: there is no monitor for the service yet. */
  services: Record<ServiceId, Monitor | null>;
}

export type GovernmentState = "ok" | "unstable" | "unknown";

export interface Government {
  nfse: GovernmentState;
  sefaz: { status: GovernmentState; unstableStates: number };
}

export const UNKNOWN_GOVERNMENT: Government = { nfse: "unknown", sefaz: { status: "unknown", unstableStates: 0 } };

const DATE = /^\d{4}-\d{2}-\d{2}$/;

type Json = Record<string, unknown>;
const object = (value: unknown): Json | null => (value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : null);

function parseMonitor(raw: Json, dates: string[]): Monitor | null {
  const { createdAt, statusClass, dailyRatios } = raw;
  if (typeof createdAt !== "string" || !DATE.test(createdAt.slice(0, 10))) return null;
  if (typeof statusClass !== "string" || !Array.isArray(dailyRatios) || dailyRatios.length !== dates.length) return null;
  const since = createdAt.slice(0, 10);
  const days: Day[] = [];
  for (const [index, entry] of dailyRatios.entries()) {
    const ratio = object(entry)?.ratio;
    if (typeof ratio !== "string" || !/^\d{1,3}(\.\d+)?$/.test(ratio) || Number(ratio) > 100) return null;
    // Before the monitor existed the service sends 0.000: that is no measurement, not an outage.
    const [whole, fraction = ""] = ratio.split(".");
    const uptime = Number(whole) * 1000 + Number(fraction.padEnd(3, "0").slice(0, 3));
    days.push({ date: dates[index], uptime: dates[index] < since ? null : uptime });
  }
  return { up: statusClass === "success", days };
}

/** null when the format changed or none of Corvo's monitors is there. */
export function parseMeasurements(body: unknown, readAt: number): Measurements | null {
  const root = object(body);
  const dates = root?.days;
  const monitors = object(root?.psp)?.monitors;
  if (!Array.isArray(dates) || dates.length === 0 || dates.length > 400 || !Array.isArray(monitors)) return null;
  const ordered = dates.every((date, i) => typeof date === "string" && DATE.test(date) && (i === 0 || date > (dates[i - 1] as string)));
  if (!ordered) return null;

  const services: Measurements["services"] = { api: null, dashboard: null, emission: null };
  for (const id of SERVICE_IDS) {
    const raw = monitors.map(object).find((monitor) => monitor?.name === MONITOR_NAMES[id]);
    if (!raw) continue;
    const parsed = parseMonitor(raw, dates as string[]);
    if (!parsed) return null;
    services[id] = parsed;
  }
  return SERVICE_IDS.some((id) => services[id]) ? { readAt, services } : null;
}

export function parseGovernment(body: unknown): Government | null {
  const root = object(body);
  const sefaz = object(root?.sefaz);
  const state = (value: unknown): value is GovernmentState => value === "ok" || value === "unstable" || value === "unknown";
  const count = sefaz?.unstableStates;
  if (!state(root?.nfse) || !state(sefaz?.status) || typeof count !== "number" || !Number.isInteger(count) || count < 0 || count > 27) return null;
  if (sefaz.status === "unstable" && count === 0) return null;
  return { nfse: root.nfse, sefaz: { status: sefaz.status, unstableStates: count } };
}

/** The last `size` days, oldest first; days the source does not send count as not measured. */
export function lastDays(monitor: Monitor | null, size: number): Day[] {
  const days = monitor?.days.slice(-size) ?? [];
  return [...Array.from({ length: size - days.length }, () => ({ date: "", uptime: null })), ...days];
}

export type Level = "ok" | "short" | "long" | "none";

export function levelOf(day: Day): Level {
  if (day.uptime === null) return "none";
  if (day.uptime >= FULL) return "ok";
  return day.uptime >= SHORT_FAILURE_FROM ? "short" : "long";
}

export interface Summary {
  days: Day[];
  measured: number;
  /** First measured day of the period. */
  since: string | null;
  /** Of the period shown, from the measured days only, rounded down to 2 decimals. */
  percentage: number | null;
}

export function summarize(monitor: Monitor | null, size: number): Summary {
  const days = lastDays(monitor, size);
  const measured = days.filter((day) => day.uptime !== null);
  const sum = measured.reduce((total, day) => total + (day.uptime as number), 0);
  return {
    days,
    measured: measured.length,
    since: measured[0]?.date ?? null,
    percentage: measured.length >= MIN_DAYS_FOR_PERCENTAGE ? Math.floor(sum / (measured.length * 10)) / 100 : null,
  };
}

/** Keeps an answer (failures included) for a minute, never serving an older one. */
function cachedForAMinute<T>(load: () => Promise<T>) {
  let entry: { at: number; value: Promise<T> } | null = null;
  const get = () => {
    if (!entry || Date.now() - entry.at >= CACHE_MS) entry = { at: Date.now(), value: load() };
    return entry.value;
  };
  return Object.assign(get, { reset: () => (entry = null) });
}

async function readJson(url: string | URL): Promise<unknown> {
  const response = await fetch(url, { headers: { accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw new Error(`status ${response.status}`);
  const text = await response.text();
  if (text.length > MAX_BODY) throw new Error("answer too large");
  return JSON.parse(text);
}

export const fetchMeasurements = cachedForAMinute<Measurements | null>(async () => {
  try {
    return parseMeasurements(await readJson(MONITORS_URL), Date.now());
  } catch {
    return null;
  }
});

export const fetchGovernment = cachedForAMinute<Government>(async () => {
  const configured = process.env.API_BASE_URL || (process.env.NODE_ENV !== "production" ? "http://localhost:3000" : undefined);
  if (!configured) return UNKNOWN_GOVERNMENT;
  try {
    return parseGovernment(await readJson(new URL("/v1/health/government", configured))) ?? UNKNOWN_GOVERNMENT;
  } catch {
    return UNKNOWN_GOVERNMENT;
  }
});

export function minutesSince(at: number): number {
  return Math.floor((Date.now() - at) / 60_000);
}

/** Forget both answers (tests only). */
export function resetStatusCache(): void {
  fetchMeasurements.reset();
  fetchGovernment.reset();
}
