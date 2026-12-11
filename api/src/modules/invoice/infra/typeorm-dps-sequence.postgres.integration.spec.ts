import { randomUUID } from 'node:crypto';
import { runWithTenant } from '@/infra/persistence/typeorm/tenant-context.storage';
import {
  createPostgresHarness,
  describePostgres,
  type PostgresHarness,
} from '@/modules/nfe/testing/postgres-harness';
import { TypeOrmDpsSequenceRepository } from './typeorm-dps-sequence.repository';

describePostgres('DPS sequence with real PostgreSQL', () => {
  let h: PostgresHarness;
  let repo: TypeOrmDpsSequenceRepository;
  const q = (table: string) => `"${h.schema}".${table}`;

  const newCompany = async (series?: string) => {
    const id = randomUUID();
    await h.admin.query(
      `INSERT INTO ${q('nfse_companies')} (id,tenant_id,legal_name,tax_id,environment${series ? ',dps_series' : ''}) VALUES ($1,$2,'Fixture',$3,'live'${series ? ',$4' : ''})`,
      [
        id,
        h.tenantId,
        String(Math.floor(Math.random() * 1e14)).padStart(14, '0'),
        ...(series ? [series] : []),
      ],
    );
    return id;
  };
  const reserveInvoice = (companyId: string, series: string, number: number) =>
    h.admin.query(
      `INSERT INTO ${q('nfse_invoices')} (id,company_id,tenant_id,status,customer_snapshot,service_snapshot,tax_snapshot,amount,competence_date,environment,dps_series,dps_number) VALUES ($1,$2,$3,'queued','{}','{}','{}',10,'2026-10-11','live',$4,$5)`,
      [randomUUID(), companyId, h.tenantId, series, number],
    );
  const reserve = (companyId: string) =>
    runWithTenant(h.tenantId, () =>
      repo.reserveNext(companyId, h.tenantId, 'live'),
    );

  beforeAll(async () => {
    h = await createPostgresHarness('dps_series');
    repo = new TypeOrmDpsSequenceRepository(h.runtime);
  });
  afterAll(async () => {
    await h.close();
  });

  it('an existing company (no series ever chosen) keeps numbering in series 1, as before', async () => {
    const company = await newCompany();
    await expect(reserve(company)).resolves.toEqual({ series: '1', number: 1 });
    await expect(reserve(company)).resolves.toEqual({ series: '1', number: 2 });
    await expect(repo.current(company, h.tenantId, 'live')).resolves.toEqual({
      series: '1',
      lastNumber: 2,
    });
  });

  it('a company with another series numbers in that series, and raiseTo and the check follow it', async () => {
    const company = await newCompany('7');
    await expect(reserve(company)).resolves.toEqual({ series: '7', number: 1 });
    await expect(
      repo.raiseTo(company, h.tenantId, 'live', 40),
    ).resolves.toEqual({ series: '7', lastNumber: 40 });
    await repo.markNumberingChecked(company, h.tenantId, 'live');
    await expect(repo.current(company, h.tenantId, 'live')).resolves.toEqual({
      series: '7',
      lastNumber: 40,
    });
  });

  it('changes the series before any number was reserved, restarting the numbering', async () => {
    const company = await newCompany();
    await repo.raiseTo(company, h.tenantId, 'live', 50);
    await repo.markNumberingChecked(company, h.tenantId, 'live');
    await expect(
      repo.changeSeriesIfUnused(company, h.tenantId, 'live', '2'),
    ).resolves.toBe('changed');
    await expect(repo.current(company, h.tenantId, 'live')).resolves.toEqual({
      series: '2',
      lastNumber: 0,
    });
    await expect(
      repo.numberingCheckedAt(company, h.tenantId, 'live'),
    ).resolves.toBeNull();
    await expect(reserve(company)).resolves.toEqual({ series: '2', number: 1 });
  });

  it('refuses once an invoice holds a DPS number, and says unchanged for the same series', async () => {
    const company = await newCompany();
    await reserve(company);
    await reserveInvoice(company, '1', 1);
    await expect(
      repo.changeSeriesIfUnused(company, h.tenantId, 'live', '2'),
    ).resolves.toBe('locked');
    await expect(
      repo.changeSeriesIfUnused(company, h.tenantId, 'live', '1'),
    ).resolves.toBe('unchanged');
    await expect(reserve(company)).resolves.toEqual({ series: '1', number: 2 });
  });

  it('two concurrent changes: one wins and the other sees a changed series', async () => {
    const company = await newCompany();
    const results = await Promise.all([
      repo.changeSeriesIfUnused(company, h.tenantId, 'live', '3'),
      repo.changeSeriesIfUnused(company, h.tenantId, 'live', '3'),
    ]);
    expect(results.sort()).toEqual(['changed', 'unchanged']);
  });
});
