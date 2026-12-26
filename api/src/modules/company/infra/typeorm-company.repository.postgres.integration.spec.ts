import { randomUUID } from 'node:crypto';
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

  it('listPage com proxyStatus só traz empresas apontadas para certificado de procurador ativo', async () => {
    const proxyCert = randomUUID();
    const ownCert = randomUUID();
    const proxyCompany = randomUUID();
    const ownCompany = randomUUID();
    const cert = (id: string, companyId: string | null, purpose: string) =>
      h.admin.query(
        `INSERT INTO ${q('nfse_certificates')} (id, company_id, tenant_id, environment, purpose, holder_kind, serial_number, issuer, subject, fingerprint, valid_from, valid_until, status, encrypted_blob, encrypted_dek, dek_iv)
         VALUES ($1::uuid, $2::uuid, $3::uuid, 'live', $4, 'unknown', '01', 'CN=AC', 'CN=X', $1::uuid::text, now() - interval '1 day', now() + interval '300 days', 'active', '\\x00', '\\x00', '\\x00')`,
        [id, companyId, h.tenantId, purpose],
      );
    for (const [id, taxId] of [
      [proxyCompany, '33333333000191'],
      [ownCompany, '44444444000191'],
    ])
      await h.admin.query(
        `INSERT INTO ${q('nfse_companies')} (id,tenant_id,legal_name,tax_id,environment) VALUES ($1,$2,'X',$3,'live')`,
        [id, h.tenantId, taxId],
      );
    await cert(ownCert, ownCompany, 'company');
    await cert(proxyCert, null, 'proxy');
    await h.admin.query(
      `UPDATE ${q('nfse_companies')} SET certificate_id=$2 WHERE id=$1`,
      [proxyCompany, proxyCert],
    );
    await h.admin.query(
      `UPDATE ${q('nfse_companies')} SET certificate_id=$2 WHERE id=$1`,
      [ownCompany, ownCert],
    );

    const ids = async (proxyStatus: 'unknown' | 'ok' | 'problem') =>
      (
        await runWithTenant(h.tenantId, () =>
          repo.listPage(h.tenantId, { limit: 50, proxyStatus }, 'live'),
        )
      ).data.map((c) => c.id);

    // 'unknown' is the column default, but a company with its own certificate has no procuration.
    expect(await ids('unknown')).toEqual([proxyCompany]);
    expect(await ids('ok')).toEqual([]);
    await h.admin.query(
      `UPDATE ${q('nfse_companies')} SET proxy_status='problem' WHERE id=$1`,
      [proxyCompany],
    );
    expect(await ids('problem')).toEqual([proxyCompany]);
    expect(await ids('unknown')).toEqual([]);
  });
});
