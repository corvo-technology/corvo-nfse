import {
  Inject,
  Injectable,
  Logger,
  Optional,
  type OnModuleInit,
} from '@nestjs/common';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import {
  IIbptTable,
  type IbptLookupResult,
} from '../../domain/fiscal/ibpt.port';

/** Folder with the tables, when it is not the one next to this file (`IBPT_DATA_DIR` sets it too). */
export const IBPT_DATA_DIR = Symbol('IBPT_DATA_DIR');

/**
 * One file per UF, `ibpt-<UF>.json.gz`, written by `scripts/update-ibpt.mjs` from the official IBPT
 * CSV ("De Olho no Imposto"). The version, the validity and the source are the same on every row of
 * the IBPT file, so they are kept once; a row is
 * `[ncm, ex, tipo, descricao, nacionalfederal, importadosfederal, estadual, municipal]`, the rates in
 * percent as text.
 */
export interface IbptFile {
  uf: string;
  /** `versao` of the IBPT file. */
  version: string;
  /** `fonte` of the IBPT file. */
  source: string;
  /** `vigenciainicio` and `vigenciafim`, `YYYY-MM-DD`. */
  validFrom: string;
  validTo: string;
  rows: [
    ncm: string,
    ex: string,
    tipo: string,
    description: string,
    nationalFederal: string,
    importedFederal: string,
    state: string,
    municipal: string,
  ][];
}

interface LoadedTable {
  version: string;
  validTo: string;
  /** By NCM: only the rows of goods (`tipo` 0) without `ex`, which is what a NF-e item is. */
  byNcm: Map<string, IbptFile['rows'][number]>;
}

const UF_PATTERN = /^[A-Z]{2}$/;

/**
 * The IBPT tables, read lazily (the first lookup of a UF) and kept in memory. A UF without a file
 * answers `unavailable`: the emission never reaches out to the network and never guesses a rate.
 */
@Injectable()
export class IbptTable implements IIbptTable, OnModuleInit {
  private readonly logger = new Logger(IbptTable.name);
  private readonly tables = new Map<string, Promise<LoadedTable | null>>();
  private readonly dir: string;

  constructor(@Optional() @Inject(IBPT_DATA_DIR) dir?: string) {
    this.dir = dir ?? process.env.IBPT_DATA_DIR ?? join(__dirname, 'data');
  }

  /**
   * Says it loud, once, when the folder has no table at all. Without this the only symptom of a missing
   * `data/*.json.gz` (the files are committed by hand, see SELF_HOSTING.md) was the per-note warning
   * `IBPT_TABLE_UNAVAILABLE`, and a production without `vTotTrib` went unnoticed.
   */
  async onModuleInit(): Promise<void> {
    // With the IBPT API configured the rates are fetched on demand; files are optional.
    if (process.env.IBPT_API_TOKEN && process.env.IBPT_CNPJ) return;
    const files = await readdir(this.dir).catch(() => [] as string[]);
    if (!files.some((name) => /^ibpt-[A-Z]{2}\.json\.gz$/.test(name)))
      this.logger.warn(
        `No IBPT table in ${this.dir}: NF-e and NFC-e go out without vTotTrib (IBPT_TABLE_UNAVAILABLE). Generate the files with scripts/update-ibpt.mjs and commit them to api/src/modules/nfe/infra/ibpt/data.`,
      );
  }

  async lookup(uf: string, ncm: string): Promise<IbptLookupResult> {
    const table = await this.table(uf.toUpperCase());
    if (!table) return { status: 'unavailable' };
    const row = table.byNcm.get(ncm);
    if (!row) return { status: 'ncm_not_found', version: table.version };
    return {
      status: 'found',
      version: table.version,
      validTo: table.validTo,
      rates: {
        nationalFederal: row[4],
        importedFederal: row[5],
        state: row[6],
        municipal: row[7],
      },
    };
  }

  private table(uf: string): Promise<LoadedTable | null> {
    let loaded = this.tables.get(uf);
    if (!loaded) {
      loaded = this.load(uf);
      this.tables.set(uf, loaded);
    }
    return loaded;
  }

  private async load(uf: string): Promise<LoadedTable | null> {
    if (!UF_PATTERN.test(uf)) return null;
    let file: IbptFile;
    try {
      const bytes = await readFile(join(this.dir, `ibpt-${uf}.json.gz`));
      file = JSON.parse(gunzipSync(bytes).toString('utf8')) as IbptFile;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
        this.logger.error(`IBPT table of ${uf} could not be read`, error);
      return null;
    }
    const byNcm = new Map<string, IbptFile['rows'][number]>();
    for (const row of file.rows)
      if (row[2] === '0' && row[1] === '' && !byNcm.has(row[0]))
        byNcm.set(row[0], row);
    return { version: file.version, validTo: file.validTo, byNcm };
  }
}
