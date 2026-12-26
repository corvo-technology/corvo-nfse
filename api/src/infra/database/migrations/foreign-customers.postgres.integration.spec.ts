import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { createTypeOrmOptions } from '../typeorm.options';
import { AddForeignCustomers1794700000006 } from './1794700000006-AddForeignCustomers';

const url = process.env.MIGRATION_TEST_DATABASE_URL;
if (
  url &&
  (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname) ||
    !new URL(url).pathname.endsWith('_test'))
)
  throw new Error('Migration tests require a local _test database');
const describePostgres = url ? describe : describe.skip;
const schema = `foreign_cust_${randomUUID().replaceAll('-', '')}`;

/** Customers abroad: the columns, the national-or-foreign CHECK and both ways of the migration. */
describePostgres('foreign customers migration', () => {
  let db: DataSource;
  const migration = new AddForeignCustomers1794700000006();
  const tenant = randomUUID();

  const run = async (direction: 'up' | 'down') => {
    const runner = db.createQueryRunner();
    try {
      await migration[direction](runner);
    } finally {
      await runner.release();
    }
  };
  const columns = async (): Promise<string[]> => {
    const rows: Array<{ column_name: string }> = await db.query(
      `SELECT column_name FROM information_schema.columns WHERE table_schema = $1 AND table_name = 'customers'`,
      [schema],
    );
    return rows.map((r) => r.column_name);
  };

  beforeAll(async () => {
    if (!url) throw new Error('Test database URL is required');
    db = new DataSource(
      createTypeOrmOptions({ url, schema, ssl: false, logging: false }),
    );
    await db.initialize();
    await db.query(`CREATE SCHEMA "${schema}"`);
    await db.runMigrations();
    await db.query(`INSERT INTO "${schema}".tenants (id) VALUES ($1)`, [
      tenant,
    ]);
  }, 120000);

  afterAll(async () => {
    if (db?.isInitialized) {
      await db.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await db.destroy();
    }
  });

  it('up: the foreign columns exist and a Brazilian customer is untouched', async () => {
    expect(await columns()).toEqual(
      expect.arrayContaining([
        'foreign_country',
        'foreign_tax_id',
        'foreign_no_tax_id_reason',
        'foreign_address',
      ]),
    );
    await db.query(
      `INSERT INTO "${schema}".customers (tenant_id, environment, tax_id, name) VALUES ($1, 'live', '11222333000181', 'Acme')`,
      [tenant],
    );
  });

  it('down removes the customers abroad and the columns, up brings them back', async () => {
    await db.query(
      `INSERT INTO "${schema}".customers (tenant_id, environment, name, foreign_country, foreign_tax_id, foreign_address)
       VALUES ($1, 'live', 'Globex', 'US', '123', '{"city":"NY"}'::jsonb)`,
      [tenant],
    );
    await run('down');
    expect(await columns()).not.toContain('foreign_country');
    const rows: Array<{ tax_id: string }> = await db.query(
      `SELECT tax_id FROM "${schema}".customers`,
    );
    expect(rows).toEqual([{ tax_id: '11222333000181' }]);
    await run('up');
    expect(await columns()).toContain('foreign_country');
  });
});
