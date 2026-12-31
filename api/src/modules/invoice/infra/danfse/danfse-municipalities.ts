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
