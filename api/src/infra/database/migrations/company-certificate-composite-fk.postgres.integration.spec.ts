import { randomUUID } from 'node:crypto';
import { runWithTenant } from '@/infra/persistence/typeorm/tenant-context.storage';
import {
  createRestrictedRuntimeDatabase,
  localTestDatabaseUrl,
  type RestrictedRuntimeDatabase,
} from '../testing/restricted-runtime-database';
import { CompanyCertificateCompositeForeignKey1794700000005 } from './1794700000005-CompanyCertificateCompositeForeignKey';

const url = localTestDatabaseUrl();
const describePostgres = url ? describe : describe.skip;

describePostgres('company to certificate composite foreign key', () => {
  let db: RestrictedRuntimeDatabase;
  const migration = new CompanyCertificateCompositeForeignKey1794700000005();
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const companyA = randomUUID();
  const certA = randomUUID();
  const certB = randomUUID();
  const certATest = randomUUID();

  const insertCertificate = (
    id: string,
    tenantId: string,
    environment: 'live' | 'test',
  ) =>
    db.admin.query(
      `INSERT INTO ${db.table('nfse_certificates')} (id, company_id, tenant_id, environment, purpose, holder_kind, serial_number, issuer, subject, fingerprint, valid_from, valid_until, status, encrypted_blob, encrypted_dek, dek_iv)
       VALUES ($1::uuid, NULL, $2::uuid, $3, 'proxy', 'unknown', '01', 'CN=AC', 'CN=X', $1::uuid::text, now() - interval '400 days', now() + interval '300 days', 'active', '\\x00', '\\x00', '\\x00')`,
      [id, tenantId, environment],
    );
  const pointerOf = async () =>
    (
      await db.admin.query<Array<{ certificate_id: string | null }>>(
        `SELECT certificate_id FROM ${db.table('nfse_companies')} WHERE id = $1`,
        [companyA],
      )
    )[0]?.certificate_id ?? null;
  /** Through the restricted role, as the application writes it. */
  const pointAs = (certificateId: string) =>
    runWithTenant(tenantA, () =>
      db.runtime.query(
        `UPDATE ${db.table('nfse_companies')} SET certificate_id = $2 WHERE id = $1`,
        [companyA, certificateId],
      ),
    );

  beforeAll(async () => {
    db = await createRestrictedRuntimeDatabase(url!, 'company_cert_fk');
    for (const id of [tenantA, tenantB])
      await db.admin.query(
        `INSERT INTO ${db.table('tenants')} (id) VALUES ($1)`,
        [id],
      );
    await db.admin.query(
      `INSERT INTO ${db.table('nfse_companies')} (id, tenant_id, legal_name, tax_id, environment) VALUES ($1, $2, 'Empresa Teste', '11222333000181', 'live')`,
      [companyA, tenantA],
    );
    await insertCertificate(certA, tenantA, 'live');
    await insertCertificate(certB, tenantB, 'live');
    await insertCertificate(certATest, tenantA, 'test');
  }, 180000);
  afterAll(async () => {
    await db?.close();
  });
  beforeEach(async () => {
    await db.admin.query(
      `UPDATE ${db.table('nfse_companies')} SET certificate_id = NULL`,
    );
  });

  it('a certificate of the same tenant and environment is accepted', async () => {
    await pointAs(certA);
    expect(await pointerOf()).toBe(certA);
  });

  it('an UPDATE that points to a certificate of another tenant fails, with a role without BYPASSRLS', async () => {
    await expect(pointAs(certB)).rejects.toThrow(
      /fk_nfse_companies_certificate_scope/,
    );
    expect(await pointerOf()).toBeNull();
  });

  it('an UPDATE that points to a certificate of the other environment fails', async () => {
    await expect(pointAs(certATest)).rejects.toThrow(
      /fk_nfse_companies_certificate_scope/,
    );
    expect(await pointerOf()).toBeNull();
  });

  it('deleting the certificate clears only the pointer', async () => {
    const id = randomUUID();
    await insertCertificate(id, tenantA, 'live');
    await pointAs(id);
    await db.admin.query(
      `DELETE FROM ${db.table('nfse_certificates')} WHERE id = $1`,
      [id],
    );
    const [row] = await db.admin.query<
      Array<{ certificate_id: string | null; tenant_id: string }>
    >(
      `SELECT certificate_id, tenant_id FROM ${db.table('nfse_companies')} WHERE id = $1`,
      [companyA],
    );
    expect(row).toEqual({ certificate_id: null, tenant_id: tenantA });
  });

  it('the constraint is validated, and up clears a pointer that already crossed tenants', async () => {
    const queryRunner = db.admin.createQueryRunner();
    try {
      await migration.down(queryRunner);
      // Without the constraint a crossed pointer can exist (as it could before this migration).
      await db.admin.query(
        `UPDATE ${db.table('nfse_companies')} SET certificate_id = $2 WHERE id = $1`,
        [companyA, certB],
      );
      await migration.up(queryRunner);
      expect(await pointerOf()).toBeNull();
      const [constraint] = await db.admin.query<
        Array<{ convalidated: boolean }>
      >(
        `SELECT c.convalidated FROM pg_constraint c WHERE c.conname = 'fk_nfse_companies_certificate_scope' AND c.connamespace = $1::regnamespace`,
        [db.schema],
      );
      expect(constraint?.convalidated).toBe(true);
    } finally {
      await queryRunner.release();
    }
  });
});
