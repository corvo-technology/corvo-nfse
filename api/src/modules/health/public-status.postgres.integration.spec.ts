import { randomUUID } from 'node:crypto';
import Redis from 'ioredis';
import { FiscalPortalBreaker } from '@/modules/invoice/application/fiscal-portal-breaker';
import {
  createPostgresHarness,
  describePostgres,
  type PostgresHarness,
} from '@/modules/nfe/testing/postgres-harness';
import { PlatformReadSession } from '@/modules/platform-admin/infra/platform-read-session';
import { AuthorityReachabilityStore } from '@/modules/portal-reachability/authority-reachability.store';
import { FiscalSituationReaderImpl } from '@/modules/portal-reachability/fiscal-situation.reader';
import { PortalReachabilityStore } from '@/modules/portal-reachability/reachability.store';
import { PublicStatusService } from './public-status.service';
import { WorkerHeartbeat, workerHeartbeatKey } from './worker-heartbeat';

const redisUrl = process.env.RATE_LIMIT_TEST_REDIS_URL;
const describeStack = redisUrl ? describePostgres : describe.skip;

describeStack('PublicStatusService on PostgreSQL and Redis', () => {
  let h: PostgresHarness;
  let redis: Redis;
  let breaker: FiscalPortalBreaker;
  let otherTenant: string;
  let otherCompany: string;

  const config = {
    get: (key: string) =>
      key === 'fiscalPortal'
        ? {
            breakerThreshold: 2,
            breakerCooldownMs: 300_000,
            uncertainMaxHours: 6,
            breakerMinTenants: 2,
          }
        : undefined,
    getOrThrow: () => ({ keyPrefix: `status-spec-${randomUUID()}` }),
  };
  const prefix = config.getOrThrow().keyPrefix;
  const fixedConfig = {
    get: config.get,
    getOrThrow: () => ({ keyPrefix: prefix }),
  } as never;

  /** A new service each time: the answers are cached for a few seconds. */
  const service = (client: Redis = redis, source = h.runtime) => {
    const monitor = new PortalReachabilityStore(client);
    const probes = new AuthorityReachabilityStore(client);
    const portal = new FiscalPortalBreaker(client, fixedConfig);
    return new PublicStatusService(
      source,
      client,
      fixedConfig,
      new PlatformReadSession(source),
      portal,
      monitor,
      probes,
      new FiscalSituationReaderImpl(portal, probes, monitor),
    );
  };

  const table = (name: string) => `"${h.schema}".${name}`;
  const minutesAgo = (minutes: number) =>
    new Date(Date.now() - minutes * 60_000);

  const addNfse = (
    status: string,
    ageMinutes: number,
    extra: { environment?: string; scheduledFor?: Date } = {},
  ) =>
    h.admin.query(
      `INSERT INTO ${table('nfse_invoices')} (id,company_id,tenant_id,status,customer_snapshot,service_snapshot,tax_snapshot,amount,competence_date,environment,created_at,scheduled_for)
       VALUES ($1,$2,$3,$4,'{}','{}','{}',10,'2026-12-10',$5,$6,$7)`,
      [
        randomUUID(),
        extra.environment === 'test' ? h.companyId : h.liveCompanyId,
        h.tenantId,
        status,
        extra.environment ?? 'live',
        minutesAgo(ageMinutes),
        extra.scheduledFor ?? null,
      ],
    );

  const addNfe = (
    status: string,
    ageMinutes: number,
    extra: { errorCode?: string; tenant?: string; company?: string } = {},
  ) =>
    h.admin.query(
      `INSERT INTO ${table('nfe_documents')} (tenant_id,company_id,environment,status,nat_op,id_dest,recipient,totals,payment,idempotency_key,request_hash,last_error_code,updated_at)
       VALUES ($1,$2,'live',$3,'Venda',1,'{}','{}','{}',$4,repeat('a',64),$5,$6)`,
      [
        extra.tenant ?? h.tenantId,
        extra.company ?? h.liveCompanyId,
        status,
        randomUUID(),
        extra.errorCode ?? null,
        minutesAgo(ageMinutes),
      ],
    );

  const beat = () => new WorkerHeartbeat(redis, fixedConfig).beat();

  beforeAll(async () => {
    h = await createPostgresHarness('pubstatus');
    // Its own database: the tests clear it, and other suites share this server.
    redis = new Redis(redisUrl as string, { db: 9 });
    otherTenant = randomUUID();
    otherCompany = randomUUID();
    await h.admin.query(`INSERT INTO ${table('tenants')} (id) VALUES ($1)`, [
      otherTenant,
    ]);
    await h.admin.query(
      `INSERT INTO ${table('nfse_companies')} (id,tenant_id,legal_name,tax_id,environment,address_state) VALUES ($1,$2,'Outra','22334455000186','live','SP')`,
      [otherCompany, otherTenant],
    );
    await h.admin.query(
      `UPDATE ${table('nfse_companies')} SET address_state = 'SP' WHERE id = $1`,
      [h.liveCompanyId],
    );
  }, 120_000);

  beforeEach(async () => {
    await redis.flushdb();
    breaker = new FiscalPortalBreaker(redis, fixedConfig);
    await h.admin.query(`DELETE FROM ${table('nfse_invoices')}`);
    await h.admin.query(`DELETE FROM ${table('nfe_documents')}`);
    await h.admin.query(`DELETE FROM ${table('nfe_contingency_states')}`);
    await beat();
  });

  afterAll(async () => {
    await redis.quit();
    await h.close();
  });

  const openPortal = async () => {
    await breaker.recordFailure('live', undefined, 'tenant-a');
    await breaker.recordFailure('live', undefined, 'tenant-b');
  };

  describe('api', () => {
    it('is up when Postgres and Redis answer', async () => {
      await expect(service().api()).resolves.toBe(true);
    });

    it('is down, and so is emission, when Redis does not answer', async () => {
      const gone = new Redis('redis://127.0.0.1:1', {
        maxRetriesPerRequest: 0,
        retryStrategy: () => null,
      });
      gone.on('error', () => undefined);
      await expect(service(gone).api()).resolves.toBe(false);
      await expect(service(gone).emission()).resolves.toBe(false);
      await expect(service(gone).government()).resolves.toEqual({
        nfse: 'unknown',
        sefaz: { status: 'unknown', unstableStates: 0 },
      });
      gone.disconnect();
    });

    it('is down, and so is emission, when Postgres does not answer', async () => {
      const broken = {
        options: h.runtime.options,
        query: () => Promise.reject(new Error('down')),
        createQueryRunner: () => ({
          connect: () => Promise.reject(new Error('down')),
        }),
      } as never;
      await expect(service(redis, broken).api()).resolves.toBe(false);
      await expect(service(redis, broken).emission()).resolves.toBe(false);
    });
  });

  describe('emission', () => {
    const emission = () => service().emission();

    it('is up with a worker and nothing waiting', async () => {
      await addNfse('queued', 5);
      await addNfe('queued', 5);
      await expect(emission()).resolves.toBe(true);
    });

    it('is down when no worker says it is alive', async () => {
      await redis.del(workerHeartbeatKey(fixedConfig));
      await expect(emission()).resolves.toBe(false);
    });

    it('records the heartbeat with a short expiry', async () => {
      const ttl = await redis.pttl(workerHeartbeatKey(fixedConfig));
      expect(ttl).toBeGreaterThan(0);
      expect(ttl).toBeLessThanOrEqual(60_000);
    });

    it('is down when a NFS-e waits in the queue past the limit', async () => {
      await addNfse('queued', 31);
      await expect(emission()).resolves.toBe(false);
    });

    it('is down when a NF-e waits in the queue past the limit', async () => {
      await addNfe('queued', 31);
      await expect(emission()).resolves.toBe(false);
    });

    it('ignores test notes and notes waiting for their own date', async () => {
      await addNfse('queued', 120, { environment: 'test' });
      await addNfse('queued', 120, { scheduledFor: minutesAgo(5) });
      await expect(emission()).resolves.toBe(true);
    });

    it('does not count the wait while the portal breaker is open', async () => {
      await addNfse('queued', 120);
      await openPortal();
      await expect(emission()).resolves.toBe(true);
    });

    it('gives the notes the whole limit again after the portal comes back', async () => {
      await addNfse('queued', 120);
      await openPortal();
      await breaker.recordSuccess('live');
      await expect(emission()).resolves.toBe(true);
    });

    it('counts them once the limit has passed since the pause ended', async () => {
      await addNfse('queued', 120);
      await redis.set(
        'nfse:portal:live:held_until',
        String(minutesAgo(31).getTime()),
      );
      await expect(emission()).resolves.toBe(false);
    });

    it('still reports a late NF-e while the NFS-e portal is paused', async () => {
      await addNfe('queued', 120);
      await openPortal();
      await expect(emission()).resolves.toBe(false);
    });

    it.each(['contingency_pending', 'retry_pending'])(
      'does not count a NF-e in %s',
      async (status) => {
        await addNfe(status, 120, { errorCode: 'SEFAZ_UNAVAILABLE' });
        await expect(emission()).resolves.toBe(true);
      },
    );

    it.each(['retry_pending', 'reconciliation_required'])(
      'does not count a NFS-e in %s after a government failure',
      async (status) => {
        await addNfse(status, 120);
        await expect(emission()).resolves.toBe(true);
      },
    );
  });

  describe('government', () => {
    const government = () => service().government();
    const comm = { errorCode: 'SEFAZ_NO_ANSWER' };

    it('is unknown with no recent data, never ok', async () => {
      await expect(government()).resolves.toEqual({
        nfse: 'unknown',
        sefaz: { status: 'unknown', unstableStates: 0 },
      });
    });

    it('is ok after recent authorizations', async () => {
      await addNfse('authorized', 5);
      await addNfe('authorized', 5);
      await h.admin.query(
        `UPDATE ${table('nfse_invoices')} SET authorized_at = now()`,
      );
      await h.admin.query(
        `UPDATE ${table('nfe_documents')} SET authorized_at = now()`,
      );
      await expect(government()).resolves.toEqual({
        nfse: 'ok',
        sefaz: { status: 'ok', unstableStates: 0 },
      });
    });

    it('calls the NFS-e portal unstable when the breaker opened', async () => {
      await openPortal();
      expect((await government()).nfse).toBe('unstable');
    });

    it('does not expose the failures of a single tenant', async () => {
      await breaker.recordFailure('live', undefined, 'tenant-a');
      await breaker.recordFailure('live', undefined, 'tenant-a');
      await breaker.recordFailure('live', undefined, 'tenant-a');
      await addNfe('retry_pending', 1, comm);
      await addNfe('retry_pending', 1, comm);
      const answer = await government();
      expect(answer.nfse).toBe('unknown');
      expect(answer.sefaz.status).toBe('unknown');
    });

    it('counts a UF with communication failures from two tenants', async () => {
      await addNfe('retry_pending', 1, comm);
      await addNfe('reconciliation_required', 1, {
        ...comm,
        tenant: otherTenant,
        company: otherCompany,
      });
      expect((await government()).sefaz).toEqual({
        status: 'unstable',
        unstableStates: 1,
      });
    });

    it('counts the UFs in contingency', async () => {
      await h.admin.query(
        `INSERT INTO ${table('nfe_contingency_states')} (uf,tp_amb,mode) VALUES ('SP',1,'svc'),('MG',1,'svc'),('PR',2,'svc'),('RS',1,'none')`,
      );
      expect((await government()).sefaz).toEqual({
        status: 'unstable',
        unstableStates: 2,
      });
    });
  });
});
