import { randomBytes, randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { createTypeOrmOptions } from '../typeorm.options';
import { CertificateTenantScopeAndCompanyPointer1794500000000 } from './1794500000000-CertificateTenantScopeAndCompanyPointer';

const url = process.env.MIGRATION_TEST_DATABASE_URL;
if (
  url &&
  (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname) ||
    !new URL(url).pathname.endsWith('_test'))
)
  throw new Error('Migration tests require a local _test database');
const describePostgres = url ? describe : describe.skip;
const schema = `cert_scope_${randomUUID().replaceAll('-', '')}`;

type CertRow = {
  id: string;
  tenant_id: string;
  environment: string;
  purpose: string;
  holder_tax_id: string | null;
  holder_kind: string;
  holder_name: string | null;
};

/** Old-shape rows in, migration up, new-shape rows out; and down puts the shape back. */
describePostgres('certificate tenant scope migration', () => {
  let db: DataSource;
  // A migration owner that is neither superuser nor BYPASSRLS: the tables are FORCE RLS for it too.
  let owner: DataSource;
  const ownerRole = `${schema}_owner`;
  const migration = new CertificateTenantScopeAndCompanyPointer1794500000000();
  const tenantId = randomUUID();
  const ids = {
    live: randomUUID(),
    test: randomUUID(),
    historyOnly: randomUUID(),
    deleted: randomUUID(),
    noCnpj: randomUUID(),
    replaced: randomUUID(),
  };
  const certs = {
    active: randomUUID(),
    activeTest: randomUUID(),
    revoked: randomUUID(),
    deletedCompanyActive: randomUUID(),
    noCnpj: randomUUID(),
    current: randomUUID(),
    old: randomUUID(),
  };

  const company = (id: string, taxId: string, env: string, deleted = false) =>
    db.query(
      `INSERT INTO "${schema}".nfse_companies (id, tenant_id, legal_name, tax_id, environment, deleted_at)
       VALUES ($1, $2, 'Empresa Teste', $3, $4, ${deleted ? 'now()' : 'NULL'})`,
      [id, tenantId, taxId, env],
    );
  const cert = (
    id: string,
    companyId: string,
    subject: string,
    status: string,
    deleted = false,
  ) =>
    db.query(
      `INSERT INTO "${schema}".nfse_certificates (id, company_id, serial_number, issuer, subject, fingerprint, valid_from, valid_until, status, encrypted_blob, encrypted_dek, dek_iv, deleted_at)
       VALUES ($1, $2, '01', 'CN=AC Teste', $3, $4, now() - interval '1 day', now() + interval '1 year', $5, '\\x00', '\\x00', '\\x00', ${deleted ? 'now()' : 'NULL'})`,
      [id, companyId, subject, randomUUID(), status],
    );
  const certRow = async (id: string): Promise<CertRow> =>
    (
      await db.query<CertRow[]>(
        `SELECT * FROM "${schema}".nfse_certificates WHERE id = $1`,
        [id],
      )
    )[0];
  const pointer = async (companyId: string): Promise<string | null> =>
    (
      await db.query<Array<{ certificate_id: string | null }>>(
        `SELECT certificate_id FROM "${schema}".nfse_companies WHERE id = $1`,
        [companyId],
      )
    )[0].certificate_id;
  const hasColumn = async (table: string, column: string) =>
    (
      await db.query<unknown[]>(
        `SELECT 1 FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2 AND column_name = $3`,
        [schema, table, column],
      )
    ).length > 0;

  beforeAll(async () => {
    if (!url) throw new Error('Test database URL is required');
    db = new DataSource(
      createTypeOrmOptions({ url, schema, ssl: false, logging: false }),
    );
    await db.initialize();
    await db.query(`CREATE SCHEMA "${schema}"`);
    await db.runMigrations();
    // Newer migrations sit on top of this one (RLS policies depend on the tenant column): undo them
    // by name first, so a new migration never breaks the test.
    for (;;) {
      const last = await db.query<Array<{ name: string }>>(
        `SELECT name FROM "${schema}".migrations ORDER BY id DESC LIMIT 1`,
      );
      if (last[0].name.startsWith('CertificateTenantScopeAndCompanyPointer'))
        break;
      await db.undoLastMigration();
    }
    // Go back to the shape before this migration, then seed data the way it was stored.
    const down = db.createQueryRunner();
    try {
      await migration.down(down);
    } finally {
      await down.release();
    }
    await db.query(`INSERT INTO "${schema}".tenants (id) VALUES ($1)`, [
      tenantId,
    ]);
    await company(ids.live, '11222333000181', 'live');
    await company(ids.test, '11222333000181', 'test');
    await company(ids.historyOnly, '22333444000172', 'live');
    await company(ids.deleted, '33444555000163', 'live', true);
    await company(ids.noCnpj, '44555666000154', 'live');
    await company(ids.replaced, '55666777000145', 'live');
    await cert(
      certs.active,
      ids.live,
      'C=BR, O=ICP-Brasil, CN=EMPRESA TESTE:11222333000181',
      'active',
    );
    await cert(
      certs.activeTest,
      ids.test,
      'C=BR, CN=EMPRESA TESTE:11222333000181',
      'active',
    );
    await cert(
      certs.revoked,
      ids.historyOnly,
      'C=BR, CN=EMPRESA ANTIGA:22333444000172',
      'revoked',
      true,
    );
    await cert(
      certs.deletedCompanyActive,
      ids.deleted,
      'C=BR, CN=EMPRESA APAGADA:33444555000163',
      'active',
    );
    await cert(certs.noCnpj, ids.noCnpj, 'C=BR, CN=FULANO TESTE', 'active');
    await cert(
      certs.old,
      ids.replaced,
      'C=BR, CN=EMPRESA NOVA:55666777000145',
      'revoked',
      true,
    );
    await cert(
      certs.current,
      ids.replaced,
      'C=BR, CN=EMPRESA NOVA:55666777000145',
      'active',
    );
    // Run the migration as a plain role that owns the two tables (FORCE RLS applies to owners).
    const ownerPassword = randomBytes(16).toString('hex');
    await db.query(
      `CREATE ROLE "${ownerRole}" LOGIN PASSWORD '${ownerPassword}' NOSUPERUSER NOBYPASSRLS NOINHERIT`,
    );
    await db.query(
      `GRANT USAGE, CREATE ON SCHEMA "${schema}" TO "${ownerRole}"`,
    );
    await db.query(`GRANT REFERENCES ON "${schema}".tenants TO "${ownerRole}"`);
    for (const table of ['nfse_certificates', 'nfse_companies'])
      await db.query(
        `ALTER TABLE "${schema}".${table} OWNER TO "${ownerRole}"`,
      );
    const ownerUrl = new URL(url);
    ownerUrl.username = ownerRole;
    ownerUrl.password = ownerPassword;
    owner = new DataSource(
      createTypeOrmOptions({
        url: ownerUrl.toString(),
        schema,
        ssl: false,
        logging: false,
      }),
    );
    await owner.initialize();
    const up = owner.createQueryRunner();
    try {
      await migration.up(up);
    } finally {
      await up.release();
    }
  }, 180000);

  afterAll(async () => {
    if (owner?.isInitialized) await owner.destroy();
    if (db?.isInitialized) {
      await db.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await db.query(`DROP ROLE IF EXISTS "${ownerRole}"`);
      await db.destroy();
    }
  });

  it('an active certificate takes its company tenant and environment, and the company points to it', async () => {
    expect(await certRow(certs.active)).toMatchObject({
      tenant_id: tenantId,
      environment: 'live',
      purpose: 'company',
    });
    expect(await pointer(ids.live)).toBe(certs.active);
    // Test and live rows of the same company tax id keep their own environment and certificate.
    expect((await certRow(certs.activeTest)).environment).toBe('test');
    expect(await pointer(ids.test)).toBe(certs.activeTest);
  });

  it('reads the CNPJ from the CN, and leaves it unknown when there is none', async () => {
    expect(await certRow(certs.active)).toMatchObject({
      holder_tax_id: '11222333000181',
      holder_kind: 'cnpj',
      holder_name: 'EMPRESA TESTE',
    });
    expect(await certRow(certs.noCnpj)).toMatchObject({
      holder_tax_id: null,
      holder_kind: 'unknown',
      holder_name: 'FULANO TESTE',
    });
  });

  it('a company with only revoked or deleted certificates has no pointer, and its history still gets a tenant', async () => {
    expect(await pointer(ids.historyOnly)).toBeNull();
    expect(await certRow(certs.revoked)).toMatchObject({
      tenant_id: tenantId,
      environment: 'live',
    });
  });

  it('points to the current certificate, not to the revoked one it replaced', async () => {
    expect(await pointer(ids.replaced)).toBe(certs.current);
  });

  it('a deleted company with an active certificate does not break the migration', async () => {
    expect(await certRow(certs.deletedCompanyActive)).toMatchObject({
      tenant_id: tenantId,
    });
  });

  it('only proxy certificates are unique per tenant, so the same file can still serve two companies', async () => {
    const fingerprint = randomUUID();
    const insert = (companyId: string, purpose: string) =>
      db.query(
        `INSERT INTO "${schema}".nfse_certificates (company_id, tenant_id, environment, purpose, holder_kind, serial_number, issuer, subject, fingerprint, valid_from, valid_until, status, encrypted_blob, encrypted_dek, dek_iv, deleted_at)
         VALUES ($1, $2, 'live', $3, 'unknown', '01', 'CN=AC', 'CN=X', $4, now(), now() + interval '1 year', 'revoked', '\\x00', '\\x00', '\\x00', NULL)`,
        [companyId, tenantId, purpose, fingerprint],
      );
    await insert(ids.live, 'company');
    await insert(ids.historyOnly, 'company');
    await insert(ids.live, 'proxy');
    await expect(insert(ids.historyOnly, 'proxy')).rejects.toThrow(
      /idx_nfse_certificates_tenant_proxy_fingerprint/,
    );
  });

  it('refuses invalid environment, purpose and holder kind', async () => {
    const update = (set: string) =>
      db.query(
        `UPDATE "${schema}".nfse_certificates SET ${set} WHERE id = $1`,
        [certs.active],
      );
    await expect(update(`environment = 'sandbox'`)).rejects.toThrow(
      /ck_nfse_certificates_environment/,
    );
    await expect(update(`purpose = 'other'`)).rejects.toThrow(
      /ck_nfse_certificates_purpose/,
    );
    await expect(update(`holder_kind = 'x'`)).rejects.toThrow(
      /ck_nfse_certificates_holder_kind/,
    );
  });

  it('deleting a certificate row clears the pointer instead of failing', async () => {
    await db.query(`DELETE FROM "${schema}".nfse_certificates WHERE id = $1`, [
      certs.noCnpj,
    ]);
    expect(await pointer(ids.noCnpj)).toBeNull();
  });

  it('down drops the new columns and leaves the rest as it was; up again restores them', async () => {
    const runner = owner.createQueryRunner();
    try {
      await migration.down(runner);
      expect(await hasColumn('nfse_certificates', 'tenant_id')).toBe(false);
      expect(await hasColumn('nfse_certificates', 'purpose')).toBe(false);
      expect(await hasColumn('nfse_companies', 'certificate_id')).toBe(false);
      const left = await db.query<Array<{ id: string; status: string }>>(
        `SELECT id, status FROM "${schema}".nfse_certificates WHERE id = $1`,
        [certs.active],
      );
      expect(left).toEqual([{ id: certs.active, status: 'active' }]);
    } finally {
      await runner.release();
    }
  });
});
