import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { createTypeOrmOptions } from '../typeorm.options';
import { AddCompanyDpsSeriesAndProxyStatus1794700000002 } from './1794700000002-AddCompanyDpsSeriesAndProxyStatus';

const url = process.env.MIGRATION_TEST_DATABASE_URL;
if (
  url &&
  (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname) ||
    !new URL(url).pathname.endsWith('_test'))
)
  throw new Error('Migration tests require a local _test database');
const describePostgres = url ? describe : describe.skip;
const schema = `dps_series_${randomUUID().replaceAll('-', '')}`;

describePostgres('company DPS series and proxy status migration', () => {
  let db: DataSource;
  const migration = new AddCompanyDpsSeriesAndProxyStatus1794700000002();
  const tenantId = randomUUID();
  const withRow = randomUUID();
  const withoutRow = randomUUID();
  const hasColumn = async (column: string) =>
    (
      await db.query<unknown[]>(
        `SELECT 1 FROM information_schema.columns WHERE table_schema = $1 AND table_name = 'nfse_companies' AND column_name = $2`,
        [schema, column],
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
    const down = db.createQueryRunner();
    try {
      await migration.down(down);
    } finally {
      await down.release();
    }
    await db.query(`INSERT INTO "${schema}".tenants (id) VALUES ($1)`, [
      tenantId,
    ]);
    for (const [id, taxId] of [
      [withRow, '11222333000181'],
      [withoutRow, '22333444000172'],
    ])
      await db.query(
        `INSERT INTO "${schema}".nfse_companies (id, tenant_id, legal_name, tax_id, environment) VALUES ($1, $2, 'Empresa Teste', $3, 'live')`,
        [id, tenantId, taxId],
      );
    await db.query(
      `INSERT INTO "${schema}".nfse_dps_sequences (company_id, series, current_number) VALUES ($1, '1', 12)`,
      [withRow],
    );
    const up = db.createQueryRunner();
    try {
      await migration.up(up);
    } finally {
      await up.release();
    }
  });

  afterAll(async () => {
    if (db?.isInitialized) {
      await db.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await db.destroy();
    }
  });

  it('existing companies keep series 1 and proxy status unknown', async () => {
    const rows = await db.query<
      Array<{
        dps_series: string;
        proxy_status: string;
        proxy_checked_at: Date | null;
        proxy_last_error: string | null;
      }>
    >(
      `SELECT dps_series, proxy_status, proxy_checked_at, proxy_last_error FROM "${schema}".nfse_companies WHERE tenant_id = $1`,
      [tenantId],
    );
    expect(rows).toHaveLength(2);
    for (const row of rows)
      expect(row).toEqual({
        dps_series: '1',
        proxy_status: 'unknown',
        proxy_checked_at: null,
        proxy_last_error: null,
      });
  });

  it('refuses a proxy status outside unknown, ok and problem', async () => {
    await expect(
      db.query(
        `UPDATE "${schema}".nfse_companies SET proxy_status = 'maybe' WHERE id = $1`,
        [withRow],
      ),
    ).rejects.toThrow(/ck_nfse_companies_proxy_status/);
  });

  it('down removes the columns; up again restores them', async () => {
    const runner = db.createQueryRunner();
    try {
      await migration.down(runner);
      expect(await hasColumn('dps_series')).toBe(false);
      expect(await hasColumn('proxy_status')).toBe(false);
      expect(await hasColumn('proxy_checked_at')).toBe(false);
      expect(await hasColumn('proxy_last_error')).toBe(false);
      await migration.up(runner);
      expect(await hasColumn('dps_series')).toBe(true);
    } finally {
      await runner.release();
    }
  });
});
