import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Non-presential NF-e (NT 2020.006): `POST /v1/invoices` (`type: "nfe"`) accepts `indPres` and an
 * `intermediary` (marketplace). The document keeps `{ indIntermed, cnpj, idCadIntTran }` so every
 * attempt builds the same `indIntermed`/`infIntermed`; null on a presential sale (the old rows).
 */
export class AddNfeIntermediary1794900000000 implements MigrationInterface {
  private schema(runner: QueryRunner): string {
    const options = runner.connection.options;
    return runner.connection.driver.escape(
      'schema' in options ? (options.schema ?? 'corvo') : 'corvo',
    );
  }

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(
      `ALTER TABLE ${this.schema(runner)}.nfe_documents ADD COLUMN IF NOT EXISTS intermediary jsonb NULL`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(
      `ALTER TABLE ${this.schema(runner)}.nfe_documents DROP COLUMN IF EXISTS intermediary`,
    );
  }
}
