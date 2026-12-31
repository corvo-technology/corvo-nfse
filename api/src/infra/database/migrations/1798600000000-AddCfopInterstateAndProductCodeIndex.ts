import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Product registry: the CFOP used for a buyer in another state, and an index to find products by
 * code. The index is not unique on purpose: codes repeated before this release must not make the
 * migration fail. The application refuses new repetitions.
 *
 * A product may also be saved with only its name: NCM and price stop being required.
 */
export class AddCfopInterstateAndProductCodeIndex1798600000000 implements MigrationInterface {
  private schema(runner: QueryRunner): string {
    const options = runner.connection.options;
    return runner.connection.driver.escape(
      'schema' in options ? (options.schema ?? 'corvo') : 'corvo',
    );
  }

  private async replaceFieldsRule(
    runner: QueryRunner,
    rule: string,
    suffix = '',
  ): Promise<void> {
    const fav = `${this.schema(runner)}.service_favorites`;
    await runner.query(
      `ALTER TABLE ${fav} DROP CONSTRAINT IF EXISTS ck_service_favorites_kind_fields`,
    );
    await runner.query(
      `ALTER TABLE ${fav} ADD CONSTRAINT ck_service_favorites_kind_fields CHECK (${rule})${suffix}`,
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
    await this.replaceFieldsRule(
      runner,
      `(kind = 'service' AND service_code IS NOT NULL) OR kind = 'product'`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    const s = this.schema(runner);
    // NOT VALID: products saved without NCM or price must not make the revert fail.
    await this.replaceFieldsRule(
      runner,
      `(kind = 'service' AND service_code IS NOT NULL) OR (kind = 'product' AND ncm IS NOT NULL AND unit_price IS NOT NULL)`,
      ' NOT VALID',
    );
    await runner.query(
      `DROP INDEX IF EXISTS ${s}.idx_service_favorites_product_code`,
    );
    await runner.query(
      `ALTER TABLE ${s}.service_favorites DROP COLUMN IF EXISTS cfop_interstate`,
    );
  }
}
