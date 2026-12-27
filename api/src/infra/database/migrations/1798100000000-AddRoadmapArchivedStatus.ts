import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Lets a roadmap item be `archived`: kept in the admin and hidden from the public site and from the
 * customers, without being declined. No row changes on the way up. On the way down the archived items
 * become `declined`, the only hidden status the old constraint accepts (their launch date is kept).
 */
export class AddRoadmapArchivedStatus1798100000000 implements MigrationInterface {
  private schema(runner: QueryRunner): string {
    const options = runner.connection.options;
    return runner.connection.driver.escape(
      'schema' in options ? (options.schema ?? 'corvo') : 'corvo',
    );
  }

  private async constrain(
    runner: QueryRunner,
    statuses: string,
  ): Promise<void> {
    const s = this.schema(runner);
    await runner.query(
      `ALTER TABLE ${s}.roadmap_items DROP CONSTRAINT IF EXISTS ck_roadmap_items_status`,
    );
    await runner.query(
      `ALTER TABLE ${s}.roadmap_items ADD CONSTRAINT ck_roadmap_items_status CHECK (status IN (${statuses}))`,
    );
  }

  async up(runner: QueryRunner): Promise<void> {
    await this.constrain(
      runner,
      "'pending', 'idea', 'planned', 'in_progress', 'launched', 'declined', 'archived'",
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(
      `UPDATE ${this.schema(runner)}.roadmap_items SET status = 'declined', updated_at = now() WHERE status = 'archived'`,
    );
    await this.constrain(
      runner,
      "'pending', 'idea', 'planned', 'in_progress', 'launched', 'declined'",
    );
  }
}
