import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { runWithoutDatabaseScope } from '@/infra/persistence/typeorm/tenant-context.storage';
import { schemaQualifier } from '@/modules/platform-admin/infra/read/schema-qualifier';
import type { MonitorCode, MonitorFinding } from './monitor.types';

interface FindingRow {
  id: string;
  code: MonitorCode;
  target_key: string;
  details: Record<string, unknown>;
  first_seen_at: Date | string;
  last_seen_at: Date | string;
  last_notified_at: Date | string | null;
  resolved_at: Date | string | null;
}

const COLUMNS =
  'id, code, target_key, details, first_seen_at, last_seen_at, last_notified_at, resolved_at';

function toFinding(row: FindingRow): MonitorFinding {
  const date = (v: Date | string) => new Date(v);
  return {
    id: row.id,
    code: row.code,
    targetKey: row.target_key,
    details: row.details,
    firstSeenAt: date(row.first_seen_at),
    lastSeenAt: date(row.last_seen_at),
    lastNotifiedAt: row.last_notified_at ? date(row.last_notified_at) : null,
    resolvedAt: row.resolved_at ? date(row.resolved_at) : null,
  };
}

/**
 * Open and resolved problems of the watchdog. A platform table (no tenant, no RLS): every query runs
 * outside any tenant scope, from the worker.
 */
@Injectable()
export class MonitorFindingsRepository {
  private readonly table: string;

  constructor(@InjectDataSource() private readonly dataSource: DataSource) {
    this.table = schemaQualifier(dataSource)('monitor_findings');
  }

  private query<R>(sql: string, params: readonly unknown[]): Promise<R[]> {
    return runWithoutDatabaseScope(() =>
      this.dataSource.query<R[]>(sql, [...params]),
    );
  }

  async listOpen(code: MonitorCode): Promise<MonitorFinding[]> {
    const rows = await this.query<FindingRow>(
      `SELECT ${COLUMNS} FROM ${this.table} WHERE code = $1 AND resolved_at IS NULL`,
      [code],
    );
    return rows.map(toFinding);
  }

  /** Latest notification among these codes, resolved findings included. */
  async lastNotifiedAt(codes: readonly MonitorCode[]): Promise<Date | null> {
    const rows = await this.query<{ at: Date | string | null }>(
      `SELECT max(last_notified_at) AS at FROM ${this.table} WHERE code = ANY($1)`,
      [codes],
    );
    return rows[0]?.at ? new Date(rows[0].at) : null;
  }

  /** Opens a problem. Returns the new row, or null when another worker opened it first. */
  async open(
    code: MonitorCode,
    targetKey: string,
    details: Record<string, unknown>,
    now: Date,
  ): Promise<MonitorFinding | null> {
    const rows = await this.query<FindingRow>(
      `INSERT INTO ${this.table} (code, target_key, details, first_seen_at, last_seen_at)
       VALUES ($1, $2, $3::jsonb, $4, $4)
       ON CONFLICT (code, target_key) WHERE resolved_at IS NULL DO NOTHING
       RETURNING ${COLUMNS}`,
      [code, targetKey, JSON.stringify(details), now],
    );
    return rows[0] ? toFinding(rows[0]) : null;
  }

  async touch(
    id: string,
    details: Record<string, unknown>,
    now: Date,
  ): Promise<void> {
    await this.query(
      `UPDATE ${this.table} SET details = $2::jsonb, last_seen_at = $3 WHERE id = $1 AND resolved_at IS NULL`,
      [id, JSON.stringify(details), now],
    );
  }

  async markNotified(id: string, now: Date): Promise<void> {
    await this.query(
      `UPDATE ${this.table} SET last_notified_at = $2 WHERE id = $1`,
      [id, now],
    );
  }

  async resolve(id: string, now: Date): Promise<void> {
    await this.query(
      `UPDATE ${this.table} SET resolved_at = $2 WHERE id = $1 AND resolved_at IS NULL`,
      [id, now],
    );
  }
}
