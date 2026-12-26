import type { MigrationInterface, QueryRunner } from 'typeorm';

/** PIS/Cofins CST and approximate tax load (Lei 12.741/2012) of a service profile. */
export class AddServiceProfileApproximateTaxes1797400000000 implements MigrationInterface {
  private table(runner: QueryRunner): string {
    const options = runner.connection.options;
    const schema = runner.connection.driver.escape(
      'schema' in options ? (options.schema ?? 'corvo') : 'corvo',
    );
    return `${schema}.company_service_tax_profiles`;
  }

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`ALTER TABLE ${this.table(runner)}
      ADD COLUMN pis_cofins_cst varchar(2),
      ADD COLUMN approximate_tax_rates jsonb`);
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`ALTER TABLE ${this.table(runner)}
      DROP COLUMN pis_cofins_cst,
      DROP COLUMN approximate_tax_rates`);
  }
}
