import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Notes issued by a schedule enter the account history with the schedule as the actor. */
export class AddScheduleAuditActor1794600000000 implements MigrationInterface {
  private schema(runner: QueryRunner): string {
    const options = runner.connection.options;
    return runner.connection.driver.escape(
      'schema' in options ? (options.schema ?? 'corvo') : 'corvo',
    );
  }

  async up(runner: QueryRunner): Promise<void> {
    const s = this.schema(runner);
    await runner.query(
      `ALTER TABLE ${s}.account_audit_events DROP CONSTRAINT IF EXISTS ck_account_audit_events_actor_type`,
    );
    await runner.query(
      `ALTER TABLE ${s}.account_audit_events ADD CONSTRAINT ck_account_audit_events_actor_type CHECK (actor_type IN ('user','agent','api_key','schedule','system'))`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    const s = this.schema(runner);
    await runner.query(
      `DELETE FROM ${s}.account_audit_events WHERE actor_type = 'schedule'`,
    );
    await runner.query(
      `ALTER TABLE ${s}.account_audit_events DROP CONSTRAINT IF EXISTS ck_account_audit_events_actor_type`,
    );
    await runner.query(
      `ALTER TABLE ${s}.account_audit_events ADD CONSTRAINT ck_account_audit_events_actor_type CHECK (actor_type IN ('user','agent','api_key','system'))`,
    );
  }
}
