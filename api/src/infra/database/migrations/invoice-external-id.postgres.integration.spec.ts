import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { createTypeOrmOptions } from '../typeorm.options';

const url = process.env.MIGRATION_TEST_DATABASE_URL;
if (
  url &&
  (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname) ||
    !new URL(url).pathname.endsWith('_test'))
)
  throw new Error('Migration tests require a local _test database');
const describePostgres = url ? describe : describe.skip;
const schema = `extid_${randomUUID().replaceAll('-', '')}`;

/** The externalId indexes (NFS-e and NF-e/NFC-e), both ways, and that the lookup really uses them. */
describePostgres('invoice externalId indexes', () => {
  let db: DataSource;

  const indexes = async (table: string): Promise<string[]> => {
    const rows: Array<{ indexname: string }> = await db.query(
      `SELECT indexname FROM pg_indexes WHERE schemaname = $1 AND tablename = $2`,
      [schema, table],
    );
    return rows.map((r) => r.indexname);
  };
  const plan = async (sql: string, params: unknown[]): Promise<string> => {
    const rows: Array<Record<string, string>> = await db.query(
      `EXPLAIN ${sql}`,
      params,
    );
    return rows.map((r) => Object.values(r)[0]).join('\n');
  };

  beforeAll(async () => {
    if (!url) throw new Error('Test database URL is required');
    db = new DataSource(
      createTypeOrmOptions({ url, schema, ssl: false, logging: false }),
    );
    await db.initialize();
    await db.query(`CREATE SCHEMA "${schema}"`);
    await db.runMigrations();
  }, 120000);

  afterAll(async () => {
    if (db?.isInitialized) {
      await db.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await db.destroy();
    }
  });

  it('up: both tables get a partial (tenant_id, external_id) index', async () => {
    expect(await indexes('nfse_invoices')).toContain(
      'idx_nfse_invoices_external_id',
    );
    expect(await indexes('nfe_documents')).toContain(
      'idx_nfe_documents_external_id',
    );
    const [row]: Array<{ indexdef: string }> = await db.query(
      `SELECT indexdef FROM pg_indexes WHERE schemaname = $1 AND indexname = 'idx_nfse_invoices_external_id'`,
      [schema],
    );
    expect(row.indexdef).toMatch(/\(tenant_id, external_id\)/);
    expect(row.indexdef).toMatch(/WHERE \(external_id IS NOT NULL\)/);
  });

  it('the exact lookup of each list uses its index', async () => {
    await db.query('SET enable_seqscan = off');
    try {
      expect(
        await plan(
          `SELECT id FROM "${schema}".nfse_invoices WHERE tenant_id = $1 AND environment = 'test' AND external_id = $2`,
          [randomUUID(), 'PED-1'],
        ),
      ).toContain('idx_nfse_invoices_external_id');
      expect(
        await plan(
          `SELECT id FROM "${schema}".nfe_documents WHERE tenant_id = $1 AND environment = 'test' AND external_id = $2 AND model = 55`,
          [randomUUID(), 'PED-1'],
        ),
      ).toContain('idx_nfe_documents_external_id');
    } finally {
      await db.query('RESET enable_seqscan');
    }
  });

  it('down then up again: the indexes go and come back', async () => {
    // Newest first: the municipality list, the product invoice of the integrations, the invoice delay of the integration rules, the implementation requests, the note quotas by type, the roadmap archived status, the platform tables, the workspace externalId and delivery workspace, the shared workspace plan, the service profile PIS/Cofins and approximate tax columns, the workspace deletion, the referral program, the access key index, the workspace name and owner, the MCP refresh sessions, the integration customer links, the roadmap seed, the roadmap tables, the NF-e marketplaces, the IBPT rates, the NF-e intermediary, the watchdog tables, the customers abroad, the company certificate composite foreign key, the invoice signing trace, the DPS series and proxy status, the certificate tenant scope for the office mode, the tenant proxy mode, the schedule audit actor, the certificate tenant scope, the weekly summary, the MEI limit, the manual review warnings; the indexes come right before them.
    await db.undoLastMigration();
    await db.undoLastMigration();
    await db.undoLastMigration();
    await db.undoLastMigration();
    await db.undoLastMigration();
    await db.undoLastMigration();
    await db.undoLastMigration();
    await db.undoLastMigration();
    await db.undoLastMigration();
    await db.undoLastMigration();
    await db.undoLastMigration();
    await db.undoLastMigration();
    await db.undoLastMigration();
    await db.undoLastMigration();
    await db.undoLastMigration();
    await db.undoLastMigration();
    await db.undoLastMigration();
    await db.undoLastMigration();
    await db.undoLastMigration();
    await db.undoLastMigration();
    await db.undoLastMigration();
    await db.undoLastMigration();
    await db.undoLastMigration();
    await db.undoLastMigration();
    await db.undoLastMigration();
    await db.undoLastMigration();
    await db.undoLastMigration();
    await db.undoLastMigration();
    await db.undoLastMigration();
    await db.undoLastMigration();
    await db.undoLastMigration();
    await db.undoLastMigration();
    await db.undoLastMigration();
    await db.undoLastMigration();
    await db.undoLastMigration();
    expect(await indexes('nfse_invoices')).not.toContain(
      'idx_nfse_invoices_external_id',
    );
    expect(await indexes('nfe_documents')).not.toContain(
      'idx_nfe_documents_external_id',
    );
    await db.runMigrations();
    expect(await indexes('nfse_invoices')).toContain(
      'idx_nfse_invoices_external_id',
    );
    expect(await indexes('nfe_documents')).toContain(
      'idx_nfe_documents_external_id',
    );
  });
});
