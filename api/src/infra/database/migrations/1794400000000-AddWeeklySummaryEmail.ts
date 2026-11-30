import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Weekly summary e-mail: each person can turn it off (`auth_users.weekly_summary_enabled`, on by
 * default), and the lifecycle ledger accepts the new kind. `auth_users` is a global table with no
 * row policy, and the ledger keeps the policies it already has.
 */
export class AddWeeklySummaryEmail1794400000000 implements MigrationInterface {
  private schema(runner: QueryRunner): string {
    const options = runner.connection.options;
    return runner.connection.driver.escape(
      'schema' in options ? (options.schema ?? 'corvo') : 'corvo',
    );
  }

  async up(runner: QueryRunner): Promise<void> {
    const s = this.schema(runner);
    await runner.query(
      `ALTER TABLE ${s}.auth_users ADD COLUMN IF NOT EXISTS weekly_summary_enabled boolean NOT NULL DEFAULT true`,
    );
    await runner.query(
      `ALTER TABLE ${s}.lifecycle_email_sends DROP CONSTRAINT IF EXISTS ck_lifecycle_email_sends_kind`,
    );
    await runner.query(
      `ALTER TABLE ${s}.lifecycle_email_sends ADD CONSTRAINT ck_lifecycle_email_sends_kind CHECK (kind IN ('first-invoice', 'monthly-summary', 'payment-pending', 'weekly-summary'))`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    const s = this.schema(runner);
    await runner.query(
      `DELETE FROM ${s}.lifecycle_email_sends WHERE kind = 'weekly-summary'`,
    );
    await runner.query(
      `ALTER TABLE ${s}.lifecycle_email_sends DROP CONSTRAINT IF EXISTS ck_lifecycle_email_sends_kind`,
    );
    await runner.query(
      `ALTER TABLE ${s}.lifecycle_email_sends ADD CONSTRAINT ck_lifecycle_email_sends_kind CHECK (kind IN ('first-invoice', 'monthly-summary', 'payment-pending'))`,
    );
    await runner.query(
      `ALTER TABLE ${s}.auth_users DROP COLUMN IF EXISTS weekly_summary_enabled`,
    );
  }
}
