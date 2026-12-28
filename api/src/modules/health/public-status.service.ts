import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type Redis from 'ioredis';
import { DataSource } from 'typeorm';
import { REDIS_CLIENT } from '@/infra/redis/redis.constants';
import {
  FISCAL_SITUATION_READER,
  type FiscalSituationReader,
} from '@/modules/fiscal-core/domain/fiscal-situation';
import { FiscalPortalBreaker } from '@/modules/invoice/application/fiscal-portal-breaker';
import { readMonitorConfig } from '@/modules/monitoring/monitor.config';
import { STALE_NFSE_QUEUE_WHERE } from '@/modules/monitoring/monitor.checks';
import {
  PlatformReadSession,
  type PlatformQuery,
} from '@/modules/platform-admin/infra/platform-read-session';
import { schemaQualifier } from '@/modules/platform-admin/infra/read/schema-qualifier';
import {
  NO_ANSWER_CODE,
  UNAVAILABLE_CODE,
} from '@/modules/nfe/application/nfe-outcome.service';
import { AuthorityReachabilityStore } from '@/modules/portal-reachability/authority-reachability.store';
import { PortalReachabilityStore } from '@/modules/portal-reachability/reachability.store';
import { cached } from './cached';
import {
  FRESH_MS,
  nfseState,
  productionAuthorities,
  sefazState,
  type GovernmentState,
  type SefazState,
} from './government-status';
import { checkPostgres, checkRedis } from './health.readiness-checks';
import { workerHeartbeatKey } from './worker-heartbeat';

export const CHECK_TIMEOUT_MS = 3_000;
export const CACHE_MS = 15_000;
/** How far back an authorization or a communication failure still describes the government now. */
const RECENT_MS = 30 * 60_000;

export interface GovernmentStatus {
  nfse: GovernmentState;
  sefaz: SefazState;
}

const UNKNOWN: GovernmentStatus = {
  nfse: 'unknown',
  sefaz: { status: 'unknown', unstableStates: 0 },
};

/**
 * What the public status page and the uptime monitors ask. It only reads what Corvo already
 * observed: no call to the government and no certificate. The answers carry no counts of notes,
 * names, errors or ids.
 */
@Injectable()
export class PublicStatusService {
  private readonly logger = new Logger(PublicStatusService.name);
  private readonly table: (name: string) => string;

  constructor(
    private readonly dataSource: DataSource,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    private readonly config: ConfigService,
    private readonly session: PlatformReadSession,
    private readonly breaker: FiscalPortalBreaker,
    private readonly monitor: PortalReachabilityStore,
    private readonly probes: AuthorityReachabilityStore,
    @Inject(FISCAL_SITUATION_READER)
    private readonly situations: FiscalSituationReader,
  ) {
    this.table = schemaQualifier(dataSource);
  }

  /** Postgres and Redis answer. */
  readonly api = cached(CACHE_MS, () =>
    this.guard('api', false, async () => {
      const checks = await Promise.all([
        checkPostgres(this.dataSource),
        checkRedis(this.redis),
      ]);
      return checks.every((check) => check.status === 'ok');
    }),
  );

  /** A worker is running and no note that could go out is waiting past the limit. */
  readonly emission = cached(CACHE_MS, () =>
    this.guard('emission', false, () => this.emissionMoves(new Date())),
  );

  readonly government = cached(CACHE_MS, () =>
    this.guard('government', UNKNOWN, async () => {
      const now = new Date();
      const [nfse, sefaz] = await Promise.all([
        this.guard('nfse', UNKNOWN.nfse, () => this.nfse(now)),
        this.guard('sefaz', UNKNOWN.sefaz, () => this.sefaz(now)),
      ]);
      return { nfse, sefaz };
    }),
  );

  private async emissionMoves(now: Date): Promise<boolean> {
    if (!(await this.redis.get(workerHeartbeatKey(this.config)))) return false;
    const minutes = readMonitorConfig(this.config).queueStaleMinutes;
    const since = new Date(now.getTime() - minutes * 60_000);
    // While the portal is paused the NFS-e wait in `queued`, and they have the whole limit again
    // once the pause ends. NF-e and NFC-e never wait for the government in `queued`: an open
    // breaker moves them to `retry_pending` or contingency, which are not looked at here.
    const heldUntil = await this.breaker.heldUntil('live');
    const portalHeld = heldUntil !== null && heldUntil >= since;
    return this.read(async (q) => {
      const [nfe] = await q<{ late: boolean }>(
        `SELECT EXISTS (SELECT 1 FROM ${this.table('nfe_documents')}
           WHERE environment = 'live' AND status = 'queued' AND updated_at < $1) AS late`,
        [since],
      );
      if (nfe?.late) return false;
      if (portalHeld) return true;
      const [nfse] = await q<{ late: boolean }>(
        `SELECT EXISTS (SELECT 1 FROM ${this.table('nfse_invoices')}
           WHERE ${STALE_NFSE_QUEUE_WHERE}) AS late`,
        [now, minutes],
      );
      return !nfse?.late;
    });
  }

  private async nfse(now: Date): Promise<GovernmentState> {
    const [status, breakerTenants, state, recentlyAuthorized] =
      await Promise.all([
        this.breaker.status('live'),
        this.breaker.failingTenants('live'),
        this.monitor.load(),
        this.authorizedSince('nfse_invoices', now),
      ]);
    return nfseState(
      {
        breakerOpen: !status.available,
        breakerTenants,
        network: state.phase === 'incident' ? state.health : 'ok',
        checkedAt: state.lastCheckAt ? new Date(state.lastCheckAt) : null,
        recentlyAuthorized,
      },
      now,
    );
  }

  private async sefaz(now: Date): Promise<SefazState> {
    const [authorities, probes, network, rows, recentlyAuthorized] =
      await Promise.all([
        Promise.all(
          productionAuthorities().map(async (authority) => ({
            authority,
            situation: await this.situations.situation({
              authority,
              environment: 'live',
            }),
          })),
        ),
        this.probes.all(),
        this.monitor.current(),
        this.sefazRows(new Date(now.getTime() - RECENT_MS)),
        this.authorizedSince('nfe_documents', now),
      ]);
    const fresh = new Set(
      probes
        .filter(
          (p) => now.getTime() - new Date(p.checkedAt).getTime() <= FRESH_MS,
        )
        .map((p) => p.authority),
    );
    const ufsOf = (kind: string) =>
      rows.filter((row) => row.kind === kind).map((row) => row.uf);
    return sefazState({
      authorities: authorities.map((a) => ({
        ...a,
        probeFresh: fresh.has(a.authority),
      })),
      network: network.state,
      failingUfs: ufsOf('failing'),
      contingencyUfs: ufsOf('contingency'),
      recentlyAuthorized,
    });
  }

  private sefazRows(since: Date) {
    return this.read((q) =>
      q<{ kind: 'failing' | 'contingency'; uf: string }>(
        `SELECT 'failing' AS kind, upper(c.address_state) AS uf
           FROM ${this.table('nfe_documents')} d
           JOIN ${this.table('nfse_companies')} c ON c.id = d.company_id
          WHERE d.environment = 'live' AND d.updated_at >= $1
            AND d.last_error_code = ANY($2) AND c.address_state IS NOT NULL
          GROUP BY upper(c.address_state)
         HAVING count(DISTINCT d.tenant_id) >= 2
         UNION ALL
         SELECT 'contingency' AS kind, upper(uf) AS uf
           FROM ${this.table('nfe_contingency_states')}
          WHERE tp_amb = 1 AND mode = 'svc'`,
        [since, [NO_ANSWER_CODE, UNAVAILABLE_CODE]],
      ),
    );
  }

  private async authorizedSince(
    table: 'nfse_invoices' | 'nfe_documents',
    now: Date,
  ): Promise<boolean> {
    const [row] = await this.read((q) =>
      q<{ found: boolean }>(
        `SELECT EXISTS (SELECT 1 FROM ${this.table(table)}
           WHERE environment = 'live' AND authorized_at >= $1) AS found`,
        [new Date(now.getTime() - RECENT_MS)],
      ),
    );
    return row?.found ?? false;
  }

  /** A read-only look across tenants that Postgres itself cuts short. */
  private read<T>(work: (q: PlatformQuery) => Promise<T>): Promise<T> {
    return this.session.run(async (q) => {
      await q(`SET LOCAL statement_timeout = ${CHECK_TIMEOUT_MS}`);
      return work(q);
    });
  }

  /** Never throws and never takes longer than the limit: a check that cannot answer is `fallback`. */
  private async guard<T>(
    name: string,
    fallback: T,
    work: () => Promise<T>,
  ): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        work(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error('Health check timed out')),
            CHECK_TIMEOUT_MS,
          );
        }),
      ]);
    } catch (error: unknown) {
      this.logger.warn(
        { err: error, check: name },
        'Public health check failed',
      );
      return fallback;
    } finally {
      clearTimeout(timer);
    }
  }
}
