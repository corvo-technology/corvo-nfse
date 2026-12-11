import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { createTypeOrmOptions } from '../typeorm.options';
import { AddInvoiceSigningTrace1794700000004 } from './1794700000004-AddInvoiceSigningTrace';

const url = process.env.MIGRATION_TEST_DATABASE_URL;
if (
  url &&
  (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname) ||
    !new URL(url).pathname.endsWith('_test'))
)
  throw new Error('Migration tests require a local _test database');
const describePostgres = url ? describe : describe.skip;
const schema = `signtrace_${randomUUID().replaceAll('-', '')}`;

/** The invoice signing trace is added without a long lock on nfse_invoices (NOT VALID + VALIDATE, CONCURRENTLY). */
describePostgres('invoice signing trace migration', () => {
  let db: DataSource;
  const migration = new AddInvoiceSigningTrace1794700000004();
  const constraintNames = [
    'fk_nfse_invoices_signing_certificate',
    'fk_nfse_invoices_cancellation_certificate',
    'ck_nfse_invoices_requested_by_type',
  ];

  const constraints = async () =>
    db.query<Array<{ conname: string; convalidated: boolean }>>(
      `SELECT c.conname, c.convalidated FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid JOIN pg_namespace n ON n.oid = t.relnamespace
       WHERE n.nspname = $1 AND t.relname = 'nfse_invoices' AND c.conname = ANY($2) ORDER BY c.conname`,
      [schema, constraintNames],
    );
  const index = async () =>
    db.query<Array<{ indisvalid: boolean }>>(
      `SELECT i.indisvalid FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = $1 AND c.relname = 'idx_nfse_invoices_signing_certificate'`,
      [schema],
    );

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

  it('opts out of the transaction, as CREATE INDEX CONCURRENTLY requires', () => {
    expect(migration.transaction).toBe(false);
  });

  it('up: constraints end validated and the index is valid', async () => {
    const rows = await constraints();
    expect(rows.map((r) => r.conname)).toEqual([...constraintNames].sort());
    expect(rows.every((r) => r.convalidated)).toBe(true);
    expect(await index()).toEqual([{ indisvalid: true }]);
  });

  it('down outside a transaction drops the index CONCURRENTLY; up again is safe to repeat', async () => {
    const runner = db.createQueryRunner();
    try {
      await migration.down(runner);
      expect(await index()).toEqual([]);
      expect(await constraints()).toEqual([]);
      await migration.up(runner);
      await migration.up(runner);
      expect(await index()).toEqual([{ indisvalid: true }]);
      expect((await constraints()).every((r) => r.convalidated)).toBe(true);
    } finally {
      await runner.release();
    }
  });

  it('down inside a transaction (how TypeORM reverts) still works, with a plain DROP INDEX', async () => {
    const runner = db.createQueryRunner();
    try {
      await runner.startTransaction();
      await migration.down(runner);
      await runner.commitTransaction();
      expect(await index()).toEqual([]);
      await migration.up(runner);
      expect(await index()).toEqual([{ indisvalid: true }]);
    } finally {
      await runner.release();
    }
  });
});
