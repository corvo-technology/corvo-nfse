/**
 * The list of municipalities on the national NFS-e standard, built from the rows of the Receita
 * Federal panel. The rules are the ones of web/scripts/build-nfse-municipalities.mjs.
 */

/** 2 = Emissor Nacional, 1 = only shares notes with the national environment, 0 = agreement not active. */
export type MunicipalityStatus = 0 | 1 | 2;

/** [IBGE code, name, state, status, start date (YYYY-MM-DD, or "" when unknown)] */
export type MunicipalityRow = [
  ibge: number,
  name: string,
  uf: string,
  status: MunicipalityStatus,
  since: string,
];

/** Same shape as web/lib/docs/data/nfse-municipios.json. */
export interface MunicipalityList {
  source: { name: string; url: string; date: string };
  counts: {
    total: number;
    emissorNacional: number;
    ambienteNacional: number;
    naoAtivo: number;
  };
  rows: MunicipalityRow[];
}

export const PANEL_SOURCE = {
  name: 'Receita Federal, Portal da NFS-e: Monitoramento das Adesões',
  url: 'https://www.gov.br/nfse/pt-br/municipios/monitoramento-adesoes',
};

/** Columns read from the panel, in this order. */
export const PANEL_COLUMNS = [
  'UF',
  'NomeMunicipio',
  'AderenteAmbienteNacional',
  'AderenteEmissorNacional',
  'StatusPersonalizado',
] as const;

const STATES = 27;
/** A day in which more municipalities than this change status is taken as a broken source. */
const MAX_CHANGED_SHARE = 0.1;

/** Why an answer of the panel was refused. Nothing is saved when this is thrown. */
export class PanelRejectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PanelRejectedError';
  }
}

/** Same municipality, different name in the Receita's data: "state|name (normalized)" -> IBGE code. */
const RENAMED = new Map<string, number>([
  ['GO|BOM JESUS', 5203500], // Bom Jesus de Goiás
  ['MT|SANTO ANTONIO DO LEVERGER', 5107800], // Santo Antônio de Leverger
  ['BA|LAGEDO DO TABOCAL', 2919058], // Lajedo do Tabocal
  ['BA|SANTA TERESINHA', 2928505], // Santa Terezinha
  ['RN|ARES', 2401206], // Arez
  ['RN|BOA SAUDE', 2405306], // Januário Cicco (renamed)
  ['SE|AMPARO DE SAO FRANCISCO', 2800100], // Amparo do São Francisco
  ['RR|SAO LUIZ', 1400605], // São Luiz do Anauá
  ['TO|FORTALEZA DO TABOCAO', 1708254], // Tabocão (renamed)
  ['TO|SAO VALERIO DA NATIVIDADE', 1720499], // São Valério (renamed)
  ['MG|SAO THOME DAS LETRAS', 3165206], // São Tomé das Letras
  ['PR|MUNHOZ DE MELLO', 4116307], // Munhoz de Melo
  ['MA|GOVERNADOR EDISON LOBAO', 2104552], // Ribeirãozinho do Maranhão (renamed)
]);

export const normalizeName = (text: string): string =>
  text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

function yes(value: unknown, column: string, key: string): boolean {
  if (value !== 'Sim' && value !== 'Não')
    throw new PanelRejectedError(
      `Unexpected value in ${column} for ${key}: expected "Sim" or "Não"`,
    );
  return value === 'Sim';
}

function matcher(known: readonly MunicipalityRow[]) {
  const byName = new Map(
    known.map((row) => [`${row[2]}|${normalizeName(row[1])}`, row]),
  );
  const byCode = new Map(known.map((row) => [row[0], row]));
  return (uf: unknown, name: unknown): [string, MunicipalityRow] => {
    if (typeof uf !== 'string' || typeof name !== 'string' || !name.trim())
      throw new PanelRejectedError('A row has no state or name');
    const key = `${uf}|${normalizeName(name)}`;
    const renamed = RENAMED.get(key);
    const match = renamed ? byCode.get(renamed) : byName.get(key);
    if (!match)
      throw new PanelRejectedError(`No known municipality for ${key}`);
    return [key, match];
  };
}

function statusOf(
  environment: unknown,
  issuer: unknown,
  key: string,
): MunicipalityStatus {
  const active = yes(environment, PANEL_COLUMNS[2], key);
  const national = yes(issuer, PANEL_COLUMNS[3], key);
  if (!active) return 0;
  return national ? 2 : 1;
}

function checkWhole(rows: MunicipalityRow[], changed: number): void {
  const states = new Set(rows.map((row) => row[2])).size;
  if (states !== STATES)
    throw new PanelRejectedError(`Expected ${STATES} states, got ${states}`);
  if (changed > rows.length * MAX_CHANGED_SHARE)
    throw new PanelRejectedError(
      `${changed} of ${rows.length} municipalities changed status, more than ${MAX_CHANGED_SHARE * 100}%`,
    );
}

/**
 * Matches every panel row to one municipality of the known list and checks the result.
 * `previous` is the last good list: it keeps the start dates and bounds how much may change.
 */
export function buildMunicipalityRows(
  panel: readonly (readonly unknown[])[],
  known: readonly MunicipalityRow[],
  previous: readonly MunicipalityRow[] = known,
): MunicipalityRow[] {
  if (panel.length !== known.length)
    throw new PanelRejectedError(
      `The panel has ${panel.length} rows, the known list has ${known.length}`,
    );
  const find = matcher(known);
  const before = new Map(previous.map((row) => [row[0], row]));
  const seen = new Set<number>();
  let changed = 0;

  const rows = panel.map((raw): MunicipalityRow => {
    const [uf, name, environment, issuer] = raw;
    const [key, [code, knownName, knownUf, , knownSince]] = find(uf, name);
    if (seen.has(code))
      throw new PanelRejectedError(`Municipality ${code} appears twice`);
    seen.add(code);
    const status = statusOf(environment, issuer, key);
    const last = before.get(code);
    if (last?.[3] !== status) changed += 1;
    return [code, knownName, knownUf, status, last?.[4] || knownSince];
  });

  checkWhole(rows, changed);
  return rows.sort(
    (a, b) => a[2].localeCompare(b[2]) || a[1].localeCompare(b[1], 'pt-BR'),
  );
}

/** `panelDate` is YYYY-MM-DD, the day the panel says it was updated. */
export function toMunicipalityList(
  rows: MunicipalityRow[],
  panelDate: string,
): MunicipalityList {
  const counts = {
    total: rows.length,
    emissorNacional: 0,
    ambienteNacional: 0,
    naoAtivo: 0,
  };
  const names = ['naoAtivo', 'ambienteNacional', 'emissorNacional'] as const;
  for (const row of rows) counts[names[row[3]]] += 1;
  return { source: { ...PANEL_SOURCE, date: panelDate }, counts, rows };
}
