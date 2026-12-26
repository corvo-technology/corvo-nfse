import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Saved customers abroad. A customer is Brazilian (`tax_id`, CPF/CNPJ) or foreign (country, NIF or
 * the reason it has none, and the address abroad); the CHECK allows exactly one of the two shapes.
 * The unique index on the CPF/CNPJ stays as it is: a NULL `tax_id` never collides in it.
 * A foreign customer is unique by country + NIF, or, without a NIF, by country + name
 * (trimmed, case-insensitive), the only stable identity such a customer has.
 */
export class AddForeignCustomers1794700000006 implements MigrationInterface {
  private schema(runner: QueryRunner): string {
    const options = runner.connection.options;
    return runner.connection.driver.escape(
      'schema' in options ? (options.schema ?? 'corvo') : 'corvo',
    );
  }

  async up(runner: QueryRunner): Promise<void> {
    const c = `${this.schema(runner)}.customers`;
    await runner.query(`ALTER TABLE ${c} ALTER COLUMN tax_id DROP NOT NULL`);
    for (const column of [
      'foreign_country varchar(2)',
      'foreign_tax_id varchar(40)',
      'foreign_no_tax_id_reason varchar(20)',
      'foreign_address jsonb',
    ])
      await runner.query(`ALTER TABLE ${c} ADD COLUMN IF NOT EXISTS ${column}`);
    await runner.query(
      `ALTER TABLE ${c} ADD CONSTRAINT ck_customers_national_or_foreign CHECK (
        (tax_id IS NOT NULL AND foreign_country IS NULL AND foreign_tax_id IS NULL
          AND foreign_no_tax_id_reason IS NULL AND foreign_address IS NULL)
        OR
        (tax_id IS NULL AND foreign_country ~ '^[A-Z]{2}$' AND foreign_country <> 'BR'
          AND foreign_address IS NOT NULL
          AND ((foreign_tax_id IS NOT NULL) <> (foreign_no_tax_id_reason IS NOT NULL))
          AND (foreign_no_tax_id_reason IS NULL OR foreign_no_tax_id_reason IN ('exempt','not_required')))
      )`,
    );
    await runner.query(
      `CREATE UNIQUE INDEX uq_customers_foreign_tax_id ON ${c} (tenant_id, environment, foreign_country, foreign_tax_id) WHERE foreign_tax_id IS NOT NULL`,
    );
    await runner.query(
      `CREATE UNIQUE INDEX uq_customers_foreign_name ON ${c} (tenant_id, environment, foreign_country, (lower(btrim(name)))) WHERE tax_id IS NULL AND foreign_tax_id IS NULL`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    const s = this.schema(runner);
    const c = `${s}.customers`;
    await runner.query(`DROP INDEX IF EXISTS ${s}.uq_customers_foreign_name`);
    await runner.query(`DROP INDEX IF EXISTS ${s}.uq_customers_foreign_tax_id`);
    // A customer abroad has no CPF/CNPJ, so it cannot exist once tax_id is mandatory again.
    await runner.query(`DELETE FROM ${c} WHERE tax_id IS NULL`);
    await runner.query(
      `ALTER TABLE ${c} DROP CONSTRAINT IF EXISTS ck_customers_national_or_foreign`,
    );
    for (const column of [
      'foreign_address',
      'foreign_no_tax_id_reason',
      'foreign_tax_id',
      'foreign_country',
    ])
      await runner.query(`ALTER TABLE ${c} DROP COLUMN IF EXISTS ${column}`);
    await runner.query(`ALTER TABLE ${c} ALTER COLUMN tax_id SET NOT NULL`);
  }
}
