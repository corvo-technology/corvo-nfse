import { readFileSync } from 'node:fs';
import { join } from 'node:path';

let names: Readonly<Record<string, string>> | undefined;

/**
 * Municipality name for an IBGE code (7 digits). The NFS-e XML only carries the code in the
 * addresses, and the DANFSe has to print the name.
 * Source: https://servicodados.ibge.gov.br/api/v1/localidades/municipios
 */
export function municipalityName(code: string): string | undefined {
  names ??= JSON.parse(
    readFileSync(join(__dirname, 'assets', 'municipalities.json'), 'utf8'),
  ) as Record<string, string>;
  return Object.hasOwn(names, code) ? names[code] : undefined;
}

/** IBGE code prefix (cUF) of each UF. */
const UF_PREFIX: Readonly<Record<string, string>> = {
  RO: '11',
  AC: '12',
  AM: '13',
  RR: '14',
  PA: '15',
  AP: '16',
  TO: '17',
  MA: '21',
  PI: '22',
  CE: '23',
  RN: '24',
  PB: '25',
  PE: '26',
  AL: '27',
  SE: '28',
  BA: '29',
  MG: '31',
  ES: '32',
  RJ: '33',
  SP: '35',
  PR: '41',
  SC: '42',
  RS: '43',
  MS: '50',
  MT: '51',
  GO: '52',
  DF: '53',
};

const comparable = (name: string): string =>
  name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');

/**
 * The IBGE code of a municipality written by name, within its UF. Only an exact match (case, accents,
 * spaces and punctuation aside) of a single municipality: a misspelt or abbreviated name has none.
 */
export function municipalityByName(
  name: string,
  uf: string,
): { code: string; name: string } | undefined {
  const prefix = UF_PREFIX[uf.trim().toUpperCase()];
  const wanted = comparable(name);
  if (!prefix || !wanted) return undefined;
  // `municipalityName` loads the table on first use.
  municipalityName('');
  const found = Object.entries(names!).filter(
    ([code, value]) => code.startsWith(prefix) && comparable(value) === wanted,
  );
  return found.length === 1
    ? { code: found[0][0], name: found[0][1] }
    : undefined;
}
