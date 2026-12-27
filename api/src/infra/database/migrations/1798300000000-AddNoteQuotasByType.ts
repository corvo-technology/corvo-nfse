import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Two quotas per period: service notes (NFS-e, the columns that already exist) and product notes
 * (NF-e and NFC-e). The Escala plan becomes unlimited, said by a flag and never by a huge number.
 *
 * Additive: the previous API version keeps running while this one is deployed. It ignores the new
 * columns, keeps counting every note in the service columns, and the periods it opens have the new
 * columns empty: this version fills them from the plan when it first reads them. Escala keeps its
 * stored allowance so that the previous version charges exactly as it does today.
 *
 * Nothing is reduced: open paid periods gain the product quota of their plan, and open Empresa
 * periods gain the new service quota. What was already used stays as it is.
 */
export class AddNoteQuotasByType1798300000000 implements MigrationInterface {
  private schema(runner: QueryRunner): string {
    const options = runner.connection.options;
    return runner.connection.driver.escape(
      'schema' in options ? (options.schema ?? 'corvo') : 'corvo',
    );
  }

  async up(runner: QueryRunner): Promise<void> {
    const s = this.schema(runner);
    await runner.query(`ALTER TABLE ${s}.plans
      ADD COLUMN product_note_allowance integer NOT NULL DEFAULT 0,
      ADD COLUMN unlimited_notes boolean NOT NULL DEFAULT false,
      ADD CONSTRAINT ck_plans_product_note_allowance CHECK (product_note_allowance >= 0)`);
    // Null = opened by the previous version: filled from the plan on the first read.
    await runner.query(`ALTER TABLE ${s}.billing_usage_periods
      ADD COLUMN product_included integer,
      ADD COLUMN unlimited boolean,
      ADD CONSTRAINT billing_usage_periods_product_included_check CHECK (product_included >= 0)`);
    /*
     * A product note (NF-e, NFC-e) is counted from the ledger itself, not from a counter: its row
     * says the period it belongs to and whether the quota or a pack of 10 paid. A row that opens a
     * pack debits one avulso and carries the units it added. Giving a note back is the refund row
     * that already exists, so a refund written by the previous version returns the unit too.
     */
    await runner.query(`ALTER TABLE ${s}.credit_transactions
      ADD COLUMN note_bucket varchar(10),
      ADD COLUMN product_period_id uuid,
      ADD COLUMN pack_units integer,
      ADD CONSTRAINT ck_credit_note_bucket CHECK (note_bucket IN ('product', 'pack')),
      ADD CONSTRAINT ck_credit_pack_units CHECK (pack_units > 0),
      ADD CONSTRAINT fk_credit_product_period_tenant FOREIGN KEY (product_period_id, tenant_id) REFERENCES ${s}.billing_usage_periods(id, tenant_id)`);
    await runner.query(
      `CREATE INDEX idx_credit_product_period ON ${s}.credit_transactions (tenant_id, product_period_id) WHERE product_period_id IS NOT NULL`,
    );
    await runner.query(
      `CREATE INDEX idx_credit_note_pack ON ${s}.credit_transactions (tenant_id) WHERE note_bucket = 'pack' OR pack_units IS NOT NULL`,
    );

    await runner.query(`
      UPDATE ${s}.plans AS plan
      SET product_note_allowance = catalog.products,
          unlimited_notes = catalog.unlimited,
          monthly_credit_allowance = GREATEST(plan.monthly_credit_allowance, catalog.services),
          updated_at = now()
      FROM (VALUES
        ('solo', 100, 500, false),
        ('equipe', 250, 2000, false),
        ('empresa', 1200, 4000, false),
        ('escala', 1200, 0, true)
      ) AS catalog(slug, services, products, unlimited)
      WHERE plan.slug = catalog.slug
    `);
    await runner.query(`SELECT set_config('app.system_context', 'on', false)`);
    await runner.query(`
      UPDATE ${s}.billing_usage_periods AS period
      SET product_included = plan.product_note_allowance,
          unlimited = plan.unlimited_notes,
          included = GREATEST(period.included, plan.monthly_credit_allowance)
      FROM ${s}.plans AS plan
      WHERE period.plan_slug = plan.slug
        AND plan.slug IN ('solo', 'equipe', 'empresa', 'escala')
        AND period.period_end > now()
    `);
    await runner.query(`SELECT set_config('app.system_context', 'off', false)`);
  }

  /**
   * Restores the previous catalog. Open periods keep the allowance they gained (nothing is taken
   * back), and the unused units of packs stop being visible to the previous version.
   */
  async down(runner: QueryRunner): Promise<void> {
    const s = this.schema(runner);
    await runner.query(
      `UPDATE ${s}.plans SET monthly_credit_allowance = 600, updated_at = now() WHERE slug = 'empresa' AND monthly_credit_allowance = 1200`,
    );
    await runner.query(`DROP INDEX ${s}.idx_credit_note_pack`);
    await runner.query(`DROP INDEX ${s}.idx_credit_product_period`);
    await runner.query(`ALTER TABLE ${s}.credit_transactions
      DROP CONSTRAINT fk_credit_product_period_tenant,
      DROP CONSTRAINT ck_credit_pack_units,
      DROP CONSTRAINT ck_credit_note_bucket,
      DROP COLUMN pack_units,
      DROP COLUMN product_period_id,
      DROP COLUMN note_bucket`);
    await runner.query(`ALTER TABLE ${s}.billing_usage_periods
      DROP CONSTRAINT billing_usage_periods_product_included_check,
      DROP COLUMN unlimited,
      DROP COLUMN product_included`);
    await runner.query(`ALTER TABLE ${s}.plans
      DROP CONSTRAINT ck_plans_product_note_allowance,
      DROP COLUMN unlimited_notes,
      DROP COLUMN product_note_allowance`);
  }
}
