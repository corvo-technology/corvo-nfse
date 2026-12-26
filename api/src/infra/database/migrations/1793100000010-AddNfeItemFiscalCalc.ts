import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Product fiscal calculation (Simples Nacional): what the engine filled for each NF-e/NFC-e item
 * (IBPT approximate taxes, CSOSN 101 credit, ICMS 500 data) is kept with the item, so every attempt
 * builds the same XML. And `p_cred_sn`, the credit rate of the company, which CSOSN 101 needs.
 */
export class AddNfeItemFiscalCalc1793100000010 implements MigrationInterface {
  private schema(runner: QueryRunner): string {
    const options = runner.connection.options;
    return runner.connection.driver.escape(
      'schema' in options ? (options.schema ?? 'corvo') : 'corvo',
    );
  }

  async up(runner: QueryRunner): Promise<void> {
    const s = this.schema(runner);
    await runner.query(
      `ALTER TABLE ${s}.nfe_document_items ADD COLUMN IF NOT EXISTS fiscal_calc jsonb`,
    );
    await runner.query(
      `ALTER TABLE ${s}.company_nfe_settings ADD COLUMN IF NOT EXISTS p_cred_sn numeric(7,4)`,
    );
    await runner.query(
      `ALTER TABLE ${s}.company_nfe_settings DROP CONSTRAINT IF EXISTS ck_company_nfe_settings_csosn`,
    );
    await runner.query(
      `ALTER TABLE ${s}.company_nfe_settings ADD CONSTRAINT ck_company_nfe_settings_csosn CHECK (default_csosn IN ('102', '101', '400', '500'))`,
    );
    await runner.query(
      `ALTER TABLE ${s}.company_nfe_settings DROP CONSTRAINT IF EXISTS ck_company_nfe_settings_p_cred_sn`,
    );
    await runner.query(
      `ALTER TABLE ${s}.company_nfe_settings ADD CONSTRAINT ck_company_nfe_settings_p_cred_sn CHECK (p_cred_sn IS NULL OR (p_cred_sn >= 0 AND p_cred_sn <= 100))`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    const s = this.schema(runner);
    await runner.query(
      `ALTER TABLE ${s}.company_nfe_settings DROP CONSTRAINT IF EXISTS ck_company_nfe_settings_p_cred_sn`,
    );
    await runner.query(
      `ALTER TABLE ${s}.company_nfe_settings DROP CONSTRAINT IF EXISTS ck_company_nfe_settings_csosn`,
    );
    await runner.query(
      `ALTER TABLE ${s}.company_nfe_settings ADD CONSTRAINT ck_company_nfe_settings_csosn CHECK (default_csosn IN ('102', '400'))`,
    );
    await runner.query(
      `ALTER TABLE ${s}.company_nfe_settings DROP COLUMN IF EXISTS p_cred_sn`,
    );
    await runner.query(
      `ALTER TABLE ${s}.nfe_document_items DROP COLUMN IF EXISTS fiscal_calc`,
    );
  }
}
