import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Product registry: the CFOP used for a buyer in another state, and an index to find products by
 * code. The index is not unique on purpose: codes repeated before this release must not make the
 * migration fail. The application refuses new repetitions.
 */
export class AddCfopInterstateAndProductCodeIndex1798600000000 implements MigrationInterface {
  private schema(runner: QueryRunner): string {
    const options = runner.connection.options;
    return runner.connection.driver.escape(
      'schema' in options ? (options.schema ?? 'corvo') : 'corvo',
    );
  }

  async up(runner: QueryRunner): Promise<void> {
    const fav = `${this.schema(runner)}.service_favorites`;
    await runner.query(
      `ALTER TABLE ${fav} ADD COLUMN IF NOT EXISTS cfop_interstate varchar(4)`,
    );
    await runner.query(
      `CREATE INDEX IF NOT EXISTS idx_service_favorites_product_code ON ${fav} (company_id, (lower(btrim(code)))) WHERE kind = 'product' AND code <> ''`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    const s = this.schema(runner);
    await runner.query(
      `DROP INDEX IF EXISTS ${s}.idx_service_favorites_product_code`,
    );
    await runner.query(
      `ALTER TABLE ${s}.service_favorites DROP COLUMN IF EXISTS cfop_interstate`,
    );
  }
}
