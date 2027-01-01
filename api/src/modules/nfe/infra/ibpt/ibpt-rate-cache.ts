import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { runWithoutDatabaseScope } from '@/infra/persistence/typeorm/tenant-context.storage';
import { schemaQualifier } from '@/modules/platform-admin/infra/read/schema-qualifier';
import type { IbptApiRate } from './ibpt-api.client';

interface Row {
  nacional: string;
  estadual: string;
  importado: string;
  municipal: string;
  versao: string;
  vigencia_inicio: string;
  vigencia_fim: string;
  chave: string | null;
  fonte: string | null;
}

const COLUMNS = `nacional::text, estadual::text, importado::text, municipal::text, versao,
  to_char(vigencia_inicio, 'YYYY-MM-DD') AS vigencia_inicio, to_char(vigencia_fim, 'YYYY-MM-DD') AS vigencia_fim,
  chave, fonte`;

const toRate = (row: Row): IbptApiRate => ({
  rates: {
    nationalFederal: row.nacional,
    importedFederal: row.importado,
    state: row.estadual,
    municipal: row.municipal,
  },
  version: row.versao,
  validFrom: row.vigencia_inicio,
  validTo: row.vigencia_fim,
  key: row.chave,
  source: row.fonte,
});

/**
 * Rates fetched from the IBPT API, kept in Postgres (platform table `ibpt_rates`: no tenant, no RLS)
 * so every api and worker instance shares them and they survive restarts.
 */
@Injectable()
export class IbptRateCache {
  private readonly table: string;

  constructor(@InjectDataSource() private readonly dataSource: DataSource) {
    this.table = schemaQualifier(dataSource)('ibpt_rates');
  }

  private query<R>(sql: string, params: readonly unknown[]): Promise<R[]> {
    return runWithoutDatabaseScope(() =>
      this.dataSource.query<R[]>(sql, [...params]),
    );
  }

  async get(uf: string, ncm: string): Promise<IbptApiRate | null> {
    const rows = await this.query<Row>(
      `SELECT ${COLUMNS} FROM ${this.table} WHERE ncm = $1 AND ex = 0 AND uf = $2`,
      [ncm, uf],
    );
    return rows[0] ? toRate(rows[0]) : null;
  }

  async upsert(uf: string, ncm: string, rate: IbptApiRate): Promise<void> {
    await this.query(
      `INSERT INTO ${this.table}
         (ncm, ex, uf, nacional, estadual, importado, municipal, versao, vigencia_inicio, vigencia_fim, chave, fonte, fetched_at)
       VALUES ($1, 0, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, now())
       ON CONFLICT (ncm, ex, uf) DO UPDATE SET
         nacional = EXCLUDED.nacional, estadual = EXCLUDED.estadual, importado = EXCLUDED.importado,
         municipal = EXCLUDED.municipal, versao = EXCLUDED.versao, vigencia_inicio = EXCLUDED.vigencia_inicio,
         vigencia_fim = EXCLUDED.vigencia_fim, chave = EXCLUDED.chave, fonte = EXCLUDED.fonte, fetched_at = now()`,
      [
        ncm,
        uf,
        rate.rates.nationalFederal,
        rate.rates.state,
        rate.rates.importedFederal,
        rate.rates.municipal,
        rate.version,
        rate.validFrom,
        rate.validTo,
        rate.key,
        rate.source,
      ],
    );
  }

  /**
   * Read only: how many cached rates are already expired (`vigencia_fim < today`) and how many expire
   * from `today` through `limit` (both `YYYY-MM-DD`).
   */
  async countValidity(
    today: string,
    limit: string,
  ): Promise<{ expired: number; expiringSoon: number }> {
    const rows = await this.query<{ expired: string; expiring: string }>(
      `SELECT count(*) FILTER (WHERE vigencia_fim < $1)::text AS expired,
              count(*) FILTER (WHERE vigencia_fim >= $1 AND vigencia_fim <= $2)::text AS expiring
         FROM ${this.table} WHERE ex = 0`,
      [today, limit],
    );
    return {
      expired: Number(rows[0]?.expired ?? 0),
      expiringSoon: Number(rows[0]?.expiring ?? 0),
    };
  }

  /** Rows whose validity ends on or before `limit` (`YYYY-MM-DD`), the oldest first. */
  async listEndingBy(limit: string): Promise<{ uf: string; ncm: string }[]> {
    return this.query<{ uf: string; ncm: string }>(
      `SELECT uf, ncm FROM ${this.table} WHERE ex = 0 AND vigencia_fim <= $1 ORDER BY vigencia_fim, ncm`,
      [limit],
    );
  }
}
