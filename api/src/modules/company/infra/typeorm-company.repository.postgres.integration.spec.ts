import { runWithTenant } from '@/infra/persistence/typeorm/tenant-context.storage';
import {
  createPostgresHarness,
  describePostgres,
  type PostgresHarness,
} from '@/modules/nfe/testing/postgres-harness';
import { CompanyOrmEntity } from './company.orm-entity';
import { TypeOrmCompanyRepository } from './typeorm-company.repository';

describePostgres('Company repository with real PostgreSQL', () => {
  let h: PostgresHarness;
  let repo: TypeOrmCompanyRepository;
  const q = (table: string) => `"${h.schema}".${table}`;

  beforeAll(async () => {
    h = await createPostgresHarness('company_save');
    repo = new TypeOrmCompanyRepository(
      h.runtime.getRepository(CompanyOrmEntity),
    );
  });
  afterAll(async () => {
    await h.close();
  });

  it('save() of a company loaded before the change does not revert series and proxy status', async () => {
    const stale = await runWithTenant(h.tenantId, () =>
      repo.findByIdAndTenantId(h.liveCompanyId, h.tenantId, 'live'),
    );
    if (!stale) throw new Error('fixture company not found');
    expect(stale.dpsSeries).toBe('1');
    expect(stale.proxyStatus).toBe('unknown');

    await h.admin.query(
      `UPDATE ${q('nfse_companies')} SET dps_series='7', proxy_status='ok', proxy_checked_at=now(), proxy_last_error='x' WHERE id=$1`,
      [h.liveCompanyId],
    );

    await repo.save(stale, h.tenantId);

    const [row]: Array<{
      dps_series: string;
      proxy_status: string;
      proxy_checked_at: Date | null;
      proxy_last_error: string | null;
    }> = await h.admin.query(
      `SELECT dps_series, proxy_status, proxy_checked_at, proxy_last_error FROM ${q('nfse_companies')} WHERE id=$1`,
      [h.liveCompanyId],
    );
    expect(row?.dps_series).toBe('7');
    expect(row?.proxy_status).toBe('ok');
    expect(row?.proxy_checked_at).not.toBeNull();
    expect(row?.proxy_last_error).toBe('x');
  });
});
