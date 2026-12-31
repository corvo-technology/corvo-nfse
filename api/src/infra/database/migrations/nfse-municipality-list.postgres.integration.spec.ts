import { MonitorFindingsRepository } from '@/modules/monitoring/monitor-findings.repository';
import { buildChecks } from '@/modules/monitoring/monitor.checks';
import { readMonitorConfig } from '@/modules/monitoring/monitor.config';
import { NfseMunicipalityListRepository } from '@/modules/nfse-municipalities/infra/nfse-municipality-list.repository';
import { PlatformReadSession } from '@/modules/platform-admin/infra/platform-read-session';
import type { ConfigService } from '@nestjs/config';
import {
  createRestrictedRuntimeDatabase,
  localTestDatabaseUrl,
  type RestrictedRuntimeDatabase,
} from '../testing/restricted-runtime-database';
import { CreateNfseMunicipalityList1798800000000 } from './1798800000000-CreateNfseMunicipalityList';

const url = localTestDatabaseUrl();
const describePostgres = url ? describe : describe.skip;
const now = new Date('2027-01-10T12:00:00Z');
const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000);

/** The stored list and its watchdog check, against a real Postgres with the runtime role. */
describePostgres('nfse municipality list', () => {
  let db: RestrictedRuntimeDatabase;
  let repository: NfseMunicipalityListRepository;

  const stale = async () => {
    const check = buildChecks(
      readMonitorConfig({ get: () => undefined } as unknown as ConfigService),
      db.table,
    ).find((c) => c.code === 'lista_municipios_desatualizada')!;
    return new PlatformReadSession(db.runtime).run((q) => check.run(q, now));
  };

  beforeAll(async () => {
    db = await createRestrictedRuntimeDatabase(url!, 'test_munic');
    repository = new NfseMunicipalityListRepository(db.runtime);
  }, 60_000);

  afterAll(async () => {
    await db?.close();
  });

  it('starts empty', async () => {
    await expect(repository.get()).resolves.toBeNull();
  });

  it('saves the last good list in one row and never goes back in date', async () => {
    const rows = (status: 0 | 1 | 2) => [
      [1200013, 'Acrelândia', 'AC', status, ''] as const,
    ];
    const save = (status: 0 | 1 | 2, panelDate: string, at: Date) =>
      repository.save(
        { rows: rows(status).map((row) => [...row]), panelDate },
        at,
      );

    await save(1, '2027-01-01', daysAgo(5));
    await save(2, '2027-01-02', daysAgo(4));
    await save(0, '2026-12-31', now);

    await expect(repository.get()).resolves.toEqual({
      rows: [[1200013, 'Acrelândia', 'AC', 2, '']],
      panelDate: '2027-01-02',
    });
  });

  it('is found by the watchdog after more than 3 days without a refresh', async () => {
    await expect(stale()).resolves.toEqual([
      {
        key: 'global',
        ids: ['nfse_municipality_list'],
        count: 1,
        since: daysAgo(4),
      },
    ]);
    await repository.save({ rows: [], panelDate: '2027-01-03' }, daysAgo(2));
    await expect(stale()).resolves.toEqual([]);
  });

  it('opens one finding per occurrence', async () => {
    const findings = new MonitorFindingsRepository(db.runtime);
    const open = () =>
      findings.open('lista_municipios_desatualizada', 'global', {}, now);
    await expect(open()).resolves.toBeTruthy();
    await expect(open()).resolves.toBeNull();
  });

  it('goes down and up again', async () => {
    const migration = new CreateNfseMunicipalityList1798800000000();
    const runner = db.admin.createQueryRunner();
    try {
      await migration.down(runner);
      await migration.up(runner);
    } finally {
      await runner.release();
    }
    const rows = await db.admin.query<unknown[]>(
      `SELECT id FROM ${db.table('nfse_municipality_list')} WHERE rows IS NULL`,
    );
    expect(rows).toHaveLength(1);
  });
});
