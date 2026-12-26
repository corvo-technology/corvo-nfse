import { randomUUID } from 'node:crypto';
import {
  createPostgresHarness,
  describePostgres,
  type PostgresHarness,
} from '@/modules/nfe/testing/postgres-harness';
import { runAsSystem } from '@/infra/persistence/typeorm/tenant-context.storage';
import { TypeOrmHolderBackfillStore } from './certificate-holder-backfill.cli';

/** The store against real PostgreSQL, as a role that RLS applies to. */
describePostgres('holder backfill store with RLS', () => {
  let h: PostgresHarness;
  const certId = randomUUID();
  const holder = {
    taxId: '52998224725',
    kind: 'cpf' as const,
    name: 'FULANO TESTE',
  };

  beforeAll(async () => {
    h = await createPostgresHarness('cert_holder_backfill');
    await h.admin.query(
      `INSERT INTO "${h.schema}".nfse_certificates (id, company_id, tenant_id, environment, holder_kind, serial_number, issuer, subject, fingerprint, valid_from, valid_until, status, encrypted_blob, encrypted_dek, dek_iv)
       VALUES ($1, $2, $3, 'test', 'unknown', '01', 'CN=AC', 'CN=X', $4, now(), now() + interval '1 year', 'active', '\\x00', '\\x00', '\\x00')`,
      [certId, h.companyId, h.tenantId, randomUUID()],
    );
  }, 180000);

  afterAll(async () => {
    await h?.close();
  });

  it('lists across tenants and writes the holder under the certificate tenant', async () => {
    const store = new TypeOrmHolderBackfillStore(h.runtime);
    const page = await store.listPage(
      '00000000-0000-0000-0000-000000000000',
      10,
    );
    expect(page.map((row) => row.id)).toEqual([certId]);
    await expect(store.updateHolder(certId, h.tenantId, holder)).resolves.toBe(
      true,
    );
    const [row] = await h.admin.query<Array<{ holder_kind: string }>>(
      `SELECT holder_kind FROM "${h.schema}".nfse_certificates WHERE id = $1`,
      [certId],
    );
    expect(row.holder_kind).toBe('cpf');
  });

  it('reports false when no row was written (another tenant)', async () => {
    const store = new TypeOrmHolderBackfillStore(h.runtime);
    await expect(
      store.updateHolder(certId, randomUUID(), holder),
    ).resolves.toBe(false);
  });

  it('without the system scope the restricted role sees nothing', async () => {
    const rows = await h.runtime.query<unknown[]>(
      `SELECT 1 FROM "${h.schema}".nfse_certificates`,
    );
    expect(rows).toEqual([]);
    const seen = await runAsSystem('certificate-holder-backfill', () =>
      h.runtime.query<unknown[]>(
        `SELECT 1 FROM "${h.schema}".nfse_certificates`,
      ),
    );
    expect(seen).toHaveLength(1);
  });
});
