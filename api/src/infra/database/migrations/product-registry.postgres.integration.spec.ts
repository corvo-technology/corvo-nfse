import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { createTypeOrmOptions } from '../typeorm.options';
import { AddCfopInterstateAndProductCodeIndex1798600000000 } from './1798600000000-AddCfopInterstateAndProductCodeIndex';

const url = process.env.MIGRATION_TEST_DATABASE_URL;
if (
  url &&
  (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname) ||
    !new URL(url).pathname.endsWith('_test'))
)
  throw new Error('Migration tests require a local _test database');
const describePostgres = url ? describe : describe.skip;
const schema = `prod_reg_${randomUUID().replaceAll('-', '')}`;

/** The interstate CFOP and the product code index, both ways, over data with repeated codes. */
describePostgres('product registry migration', () => {
  let db: DataSource;
  const migration = new AddCfopInterstateAndProductCodeIndex1798600000000();

  const run = async (direction: 'up' | 'down') => {
    const runner = db.createQueryRunner();
    try {
      await migration[direction](runner);
    } finally {
      await runner.release();
    }
  };
  const state = async () => {
    const columns: unknown[] = await db.query(
      `SELECT 1 FROM information_schema.columns WHERE table_schema = $1 AND table_name = 'service_favorites' AND column_name = 'cfop_interstate'`,
      [schema],
    );
    const indexes: Array<{ indexdef: string }> = await db.query(
      `SELECT indexdef FROM pg_indexes WHERE schemaname = $1 AND indexname = 'idx_service_favorites_product_code'`,
      [schema],
    );
    return { column: columns.length === 1, index: indexes[0]?.indexdef };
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

  it('goes up over codes already repeated, keeping every product, and down again', async () => {
    await run('down');
    expect(await state()).toEqual({ column: false, index: undefined });

    const tenant = randomUUID();
    const company = randomUUID();
    await db.query(`INSERT INTO "${schema}".tenants (id) VALUES ($1)`, [
      tenant,
    ]);
    await db.query(
      `INSERT INTO "${schema}".nfse_companies (id,tenant_id,legal_name,tax_id,environment) VALUES ($1,$2,'Company','11222333000181','test')`,
      [company, tenant],
    );
    for (const [description, code] of [
      ['A', 'DUP'],
      ['B', 'dup'],
      ['C', ''],
      ['D', ''],
    ])
      await db.query(
        `INSERT INTO "${schema}".service_favorites (tenant_id,company_id,kind,label,description,code,ncm,unit_price) VALUES ($1,$2,'product',$3::text,$3::text,$4,'61091000',1)`,
        [tenant, company, description, code],
      );

    await run('up');
    await run('up');
    const after = await state();
    expect(after.column).toBe(true);
    expect(after.index).toContain('CREATE INDEX');
    const [{ count }]: Array<{ count: string }> = await db.query(
      `SELECT count(*) FROM "${schema}".service_favorites`,
    );
    expect(Number(count)).toBe(4);

    // A product may be saved with only its name; a service still needs a code.
    const bare = (kind: string, description: string) =>
      db.query(
        `INSERT INTO "${schema}".service_favorites (tenant_id,company_id,kind,label,description) VALUES ($1,$2,$3,$4::text,$4::text)`,
        [tenant, company, kind, description],
      );
    await bare('product', 'Sem NCM');
    await expect(bare('service', 'Sem código')).rejects.toThrow(
      /ck_service_favorites_kind_fields/,
    );

    // The revert keeps that product and refuses new ones without NCM and price.
    await run('down');
    expect(await state()).toEqual({ column: false, index: undefined });
    await expect(bare('product', 'Outro')).rejects.toThrow(
      /ck_service_favorites_kind_fields/,
    );
    const [{ total }]: Array<{ total: string }> = await db.query(
      `SELECT count(*) AS total FROM "${schema}".service_favorites`,
    );
    expect(Number(total)).toBe(5);
    await run('up');
    await bare('product', 'Outro');
  });
});
