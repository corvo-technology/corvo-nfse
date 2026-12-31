/**
 * Municipalities on the national NFS-e standard: the data behind the docs page
 * "Municípios no padrão nacional". The file is built by scripts/build-nfse-municipalities.mjs
 * from the Receita Federal panel of adhesions and the IBGE list.
 */

/** 2 = Emissor Nacional, 1 = shares notes with the national environment only, 0 = agreement not active yet. */
export type MunicipalityStatus = 0 | 1 | 2;

/** [IBGE code, name, state, status, start date (YYYY-MM-DD, or "" when unknown)] */
export type MunicipalityRow = readonly [ibge: number, name: string, uf: string, status: MunicipalityStatus, since: string];

export interface MunicipalityData {
  source: { name: string; url: string; date: string };
  counts: { total: number; emissorNacional: number; ambienteNacional: number; naoAtivo: number };
  rows: readonly MunicipalityRow[];
}

export type StatusFilter = "all" | "emissor" | "ambiente" | "inactive";

const STATUS_OF_FILTER: Record<Exclude<StatusFilter, "all">, MunicipalityStatus> = { emissor: 2, ambiente: 1, inactive: 0 };

const STATES = 27;
/** Brazil has 5,571 municipalities; far fewer is a broken list. */
const MIN_ROWS = 5_500;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const COUNT_OF_STATUS = ["naoAtivo", "ambienteNacional", "emissorNacional"] as const;

function isRow(row: unknown): row is MunicipalityRow {
  if (!Array.isArray(row) || row.length !== 5) return false;
  const [ibge, name, uf, status, since] = row as unknown[];
  if (!Number.isInteger(ibge) || typeof name !== "string" || !name) return false;
  if (typeof uf !== "string" || !/^[A-Z]{2}$/.test(uf)) return false;
  if (status !== 0 && status !== 1 && status !== 2) return false;
  return typeof since === "string" && (since === "" || DATE.test(since));
}

function isSource(source: unknown): source is MunicipalityData["source"] {
  const value = source as MunicipalityData["source"] | null | undefined;
  // The url becomes a link on the page: only the government's.
  return typeof value?.name === "string" && typeof value.url === "string" && value.url.startsWith("https://www.gov.br/") && typeof value.date === "string" && DATE.test(value.date);
}

/** A whole list, with totals that match its rows, or null. */
export function parseMunicipalities(body: unknown): MunicipalityData | null {
  const data = body as MunicipalityData | null | undefined;
  if (!data || !isSource(data.source) || !Array.isArray(data.rows)) return null;
  const { rows, counts } = data;
  if (rows.length < MIN_ROWS || !rows.every(isRow)) return null;
  if (new Set(rows.map((row) => row[0])).size !== rows.length || new Set(rows.map((row) => row[2])).size !== STATES) return null;
  const tally = { total: rows.length, emissorNacional: 0, ambienteNacional: 0, naoAtivo: 0 };
  for (const row of rows) tally[COUNT_OF_STATUS[row[3]]]++;
  const matches = (Object.keys(tally) as (keyof typeof tally)[]).every((key) => counts?.[key] === tally[key]);
  return matches ? data : null;
}

/**
 * The list in use, for client components. Loaded on demand, so the 270 KB list is not part of the page
 * itself: from the site's own route (which reads the API on the server), else the file of this build.
 */
export async function loadMunicipalities(): Promise<MunicipalityData> {
  try {
    const response = await fetch("/api/municipalities", { headers: { accept: "application/json" }, signal: AbortSignal.timeout(5_000) });
    const data = response.ok ? parseMunicipalities(await response.json()) : null;
    if (data) return data;
  } catch {
    // Offline or a broken answer: the file below.
  }
  return (await import("@/lib/docs/data/nfse-municipios.json")).default as unknown as MunicipalityData;
}

/** The municipality with this 7-digit IBGE code, or undefined when the code is not on the official list. */
export function findMunicipality(rows: readonly MunicipalityRow[], code: string): MunicipalityRow | undefined {
  const wanted = Number(code);
  return /^\d{7}$/.test(code) ? rows.find((row) => row[0] === wanted) : undefined;
}

/** "São Paulo" and "sao paulo" are the same search. */
export const normalizeSearch = (text: string): string =>
  text.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();

export interface MunicipalityFilter {
  query: string;
  /** Two-letter state, or "" for all. */
  uf: string;
  status: StatusFilter;
}

/** Renamed municipalities people still look for by the old name (the Receita still uses it). */
const FORMER_NAMES: Record<number, string> = { 2104552: "Governador Edison Lobão" };

const names = new WeakMap<readonly MunicipalityRow[], string[]>();
function normalizedNames(rows: readonly MunicipalityRow[]): string[] {
  let cached = names.get(rows);
  if (!cached) {
    cached = rows.map((row) => normalizeSearch(`${row[1]} ${FORMER_NAMES[row[0]] ?? ""}`));
    names.set(rows, cached);
  }
  return cached;
}

/**
 * Every word of the query has to match: digits match the start of the IBGE code, a two-letter word
 * also matches the state, anything else matches inside the name. Names that start with the first
 * word come first; otherwise the list keeps its order (state, then name).
 */
export function filterMunicipalities(rows: readonly MunicipalityRow[], { query, uf, status }: MunicipalityFilter, ignoreStatus = false): MunicipalityRow[] {
  const words = normalizeSearch(query).split(" ").filter(Boolean);
  const wanted = status === "all" || ignoreStatus ? null : STATUS_OF_FILTER[status];
  const lowered = normalizedNames(rows);
  const found: { row: MunicipalityRow; first: boolean }[] = [];
  rows.forEach((row, index) => {
    if (uf && row[2] !== uf) return;
    if (wanted !== null && row[3] !== wanted) return;
    const name = lowered[index];
    const matches = words.every((word) => (/^\d+$/.test(word) ? String(row[0]).startsWith(word) : name.includes(word) || (word.length === 2 && word === row[2].toLowerCase())));
    if (matches) found.push({ row, first: words.length > 0 && name.startsWith(words[0]) });
  });
  return words.length > 0 ? [...found.filter((item) => item.first), ...found.filter((item) => !item.first)].map((item) => item.row) : found.map((item) => item.row);
}

export interface StateSummary {
  uf: string;
  total: number;
  emissorNacional: number;
  ambienteNacional: number;
  naoAtivo: number;
}

export function summaryByState(rows: readonly MunicipalityRow[]): StateSummary[] {
  const byState = new Map<string, StateSummary>();
  for (const [, , uf, status] of rows) {
    const entry = byState.get(uf) ?? { uf, total: 0, emissorNacional: 0, ambienteNacional: 0, naoAtivo: 0 };
    entry.total++;
    if (status === 2) entry.emissorNacional++;
    else if (status === 1) entry.ambienteNacional++;
    else entry.naoAtivo++;
    byState.set(uf, entry);
  }
  return [...byState.values()].sort((a, b) => a.uf.localeCompare(b.uf));
}
