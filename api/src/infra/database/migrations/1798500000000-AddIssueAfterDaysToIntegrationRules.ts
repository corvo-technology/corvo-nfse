import type { MigrationInterface, QueryRunner } from 'typeorm';

/** How many days after the payment a connection's rule issues the invoice; 0 keeps issuing at once. */
export class AddIssueAfterDaysToIntegrationRules1798500000000 implements MigrationInterface {
  private schema(runner: QueryRunner): string {
    const options = runner.connection.options;
    return runner.connection.driver.escape(
      'schema' in options ? (options.schema ?? 'corvo') : 'corvo',
    );
  }

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`
      ALTER TABLE ${this.schema(runner)}.integration_rules
        ADD COLUMN issue_after_days smallint NOT NULL DEFAULT 0,
        ADD CONSTRAINT ck_integration_rules_issue_after_days CHECK (issue_after_days BETWEEN 0 AND 30)
    `);
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(
      `ALTER TABLE ${this.schema(runner)}.integration_rules DROP COLUMN issue_after_days`,
    );
  }
}
