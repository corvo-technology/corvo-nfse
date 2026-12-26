import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type {
  PlatformHealth,
  PlatformHealthFinding,
} from '../../platform-admin.contract';
import { PlatformReadSession } from '../platform-read-session';
import { schemaQualifier } from './schema-qualifier';

type Row = Record<string, unknown>;
const iso = (v: unknown): string => new Date(v as string | Date).toISOString();

function toFinding(row: Row): PlatformHealthFinding {
  const details = (row.details ?? {}) as Record<string, unknown>;
  return {
    id: String(row.id),
    code: String(row.code),
    targetKey: String(row.target_key),
    count: typeof details.count === 'number' ? details.count : 0,
    ids: Array.isArray(details.ids) ? (details.ids as string[]) : [],
    extra:
      typeof details.extra === 'object' && details.extra !== null
        ? (details.extra as Record<string, number | string>)
        : {},
    firstSeenAt: iso(row.first_seen_at),
    lastSeenAt: iso(row.last_seen_at),
    resolvedAt: row.resolved_at ? iso(row.resolved_at) : null,
  };
}

/** Problems the watchdog wrote to `monitor_findings`. */
@Injectable()
export class PlatformHealthReadRepository {
  private readonly t: (table: string) => string;

  constructor(
    private readonly session: PlatformReadSession,
    @InjectDataSource() dataSource: DataSource,
    private readonly config: ConfigService,
  ) {
    this.t = schemaQualifier(dataSource);
  }

  async snapshot(now: Date): Promise<PlatformHealth> {
    const since = new Date(now.getTime() - 24 * 3_600_000);
    const cols =
      'id, code, target_key, details, first_seen_at, last_seen_at, resolved_at';
    const { open, resolved } = await this.session.run(async (q) => ({
      open: await q<Row>(
        `SELECT ${cols} FROM ${this.t('monitor_findings')}
          WHERE resolved_at IS NULL ORDER BY first_seen_at ASC`,
      ),
      resolved: await q<Row>(
        `SELECT ${cols} FROM ${this.t('monitor_findings')}
          WHERE resolved_at >= $1 ORDER BY resolved_at DESC`,
        [since],
      ),
    }));
    return {
      monitorEnabled: this.config.get<boolean>('MONITOR_ENABLED') ?? false,
      open: open.map(toFinding),
      resolvedLast24h: resolved.map(toFinding),
    };
  }
}
