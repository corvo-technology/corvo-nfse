import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import type { IbptFile } from '../infra/ibpt/ibpt-table';
import type { IIbptTable } from '../domain/fiscal/ibpt.port';

/**
 * FIXTURE ONLY. These rates are made up to give round numbers in tests: they are NOT the IBPT rates
 * and must never be shipped as data. The real tables come from `scripts/update-ibpt.mjs`.
 */
export const IBPT_FIXTURE_SP: IbptFile = {
  uf: 'SP',
  version: 'TEST.1',
  source: 'IBPT',
  validFrom: '2026-01-01',
  validTo: '2026-12-31',
  rows: [
    // ncm, ex, tipo, description, national federal, imported federal, state, municipal
    [
      '61091000',
      '',
      '0',
      'Fixture: camiseta',
      '10.00',
      '20.00',
      '18.00',
      '0.00',
    ],
    [
      '21069090',
      '',
      '0',
      'Fixture: preparação',
      '5.00',
      '15.00',
      '12.00',
      '1.00',
    ],
    [
      '61091000',
      '1',
      '0',
      'Fixture: camiseta ex 1',
      '99.00',
      '99.00',
      '99.00',
      '99.00',
    ],
    [
      '01012100',
      '',
      '1',
      'Fixture: not a product',
      '99.00',
      '99.00',
      '99.00',
      '99.00',
    ],
  ],
};

/** Writes the fixture as `ibpt-<UF>.json.gz` in a new temp folder and returns the folder. */
export function writeIbptFixture(
  files: IbptFile[] = [IBPT_FIXTURE_SP],
  dir: string = mkdtempSync(join(tmpdir(), 'ibpt-')),
): string {
  for (const file of files)
    writeFileSync(
      join(dir, `ibpt-${file.uf}.json.gz`),
      gzipSync(JSON.stringify(file)),
    );
  return dir;
}

/** The fixture as an in-memory table (no file involved). */
export function fixtureIbptTable(file: IbptFile = IBPT_FIXTURE_SP): IIbptTable {
  return {
    lookup: (uf, ncm) => {
      if (uf !== file.uf) return Promise.resolve({ status: 'unavailable' });
      const row = file.rows.find(
        (r) => r[0] === ncm && r[1] === '' && r[2] === '0',
      );
      return Promise.resolve(
        row
          ? {
              status: 'found',
              version: file.version,
              validTo: file.validTo,
              rates: {
                nationalFederal: row[4],
                importedFederal: row[5],
                state: row[6],
                municipal: row[7],
              },
            }
          : { status: 'ncm_not_found', version: file.version },
      );
    },
  };
}
