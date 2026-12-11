import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { createTypeOrmOptions } from '../typeorm.options';
import { AddTenantProxyMode1794700000000 } from './1794700000000-AddTenantProxyMode';

const url = process.env.MIGRATION_TEST_DATABASE_URL;
if (
  url &&
  (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname) ||
    !new URL(url).pathname.endsWith('_test'))
)
  throw new Error('Migration tests require a local _test database');
const describePostgres = url ? describe : describe.skip;
const schema = `proxy_mode_${randomUUID().replaceAll('-', '')}`;

/** Office mode columns of tenant_settings, both ways. */
describePostgres('tenant proxy mode migration', () => {
  let db: DataSource;
  const migration = new AddTenantProxyMode1794700000000();

  const columns = async (): Promise<string[]> => {
    const rows: Array<{ column_name: string }> = await db.query(
      `SELECT column_name FROM information_schema.columns WHERE table_schema = $1 AND table_name = 'tenant_settings' AND column_name IN ('proxy_mode','default_dps_series') ORDER BY column_name`,
      [schema],
    );
    return rows.map((r) => r.column_name);
  };
  const insertSettings = async (series?: string) => {
    const tenantId = randomUUID();
    await db.query(`INSERT INTO "${schema}".tenants (id) VALUES ($1)`, [
      tenantId,
    ]);
    await db.query(
      `INSERT INTO "${schema}".tenant_settings (tenant_id${series ? ', default_dps_series' : ''}) VALUES ($1${series ? ', $2' : ''})`,
      series ? [tenantId, series] : [tenantId],
    );
    return tenantId;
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

  it('up: tenant novo nasce em modo 1 e a série padrão só aceita o formato do TSSerieDPS', async () => {
    expect(await columns()).toEqual(['default_dps_series', 'proxy_mode']);
    const tenantId = await insertSettings();
    const rows: Array<{ proxy_mode: boolean; default_dps_series: null }> =
      await db.query(
        `SELECT proxy_mode, default_dps_series FROM "${schema}".tenant_settings WHERE tenant_id = $1`,
        [tenantId],
      );
    expect(rows[0]).toEqual({ proxy_mode: false, default_dps_series: null });
    await insertSettings('2');
    await insertSettings('89999');
    await expect(insertSettings('ABC')).rejects.toThrow(
      /ck_tenant_settings_default_dps_series/,
    );
    await expect(insertSettings('90000')).rejects.toThrow(
      /ck_tenant_settings_default_dps_series/,
    );
  });

  it('down remove as colunas; up de novo restaura e é seguro repetir', async () => {
    const runner = db.createQueryRunner();
    try {
      await migration.down(runner);
      expect(await columns()).toEqual([]);
      await migration.up(runner);
      await migration.up(runner);
      expect(await columns()).toEqual(['default_dps_series', 'proxy_mode']);
    } finally {
      await runner.release();
    }
  });
});
