import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Public roadmap. Two platform tables (not tenant data, so, like ibpt_rates, no RLS and no foreign
 * keys; they are read and written with raw SQL by RoadmapRepository):
 * - roadmap_items: what the owner plans, with the suggestions of the customers waiting for approval
 *   (status `pending`). The author columns exist only for the admin and never leave the API.
 * - roadmap_likes: one like per person (PK item + user), with the workspace that was active at the time.
 */
export class CreateRoadmap1797000000000 implements MigrationInterface {
  private schema(runner: QueryRunner): string {
    const options = runner.connection.options;
    return runner.connection.driver.escape(
      'schema' in options ? (options.schema ?? 'corvo') : 'corvo',
    );
  }

  async up(runner: QueryRunner): Promise<void> {
    const s = this.schema(runner);
    await runner.query(`
      CREATE TABLE IF NOT EXISTS ${s}.roadmap_items (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        status varchar(20) NOT NULL,
        title_pt varchar(200) NOT NULL,
        description_pt text NOT NULL,
        title_en varchar(200),
        description_en text,
        launched_at timestamptz,
        suggested_by_auth_user_id uuid,
        suggested_by_tenant_id uuid,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT ck_roadmap_items_status CHECK (status IN ('pending', 'idea', 'planned', 'in_progress', 'launched', 'declined'))
      )
    `);
    await runner.query(
      `CREATE INDEX IF NOT EXISTS idx_roadmap_items_status ON ${s}.roadmap_items (status)`,
    );
    await runner.query(`
      CREATE TABLE IF NOT EXISTS ${s}.roadmap_likes (
        item_id uuid NOT NULL,
        auth_user_id uuid NOT NULL,
        tenant_id uuid NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (item_id, auth_user_id)
      )
    `);
  }

  async down(runner: QueryRunner): Promise<void> {
    const s = this.schema(runner);
    await runner.query(`DROP TABLE IF EXISTS ${s}.roadmap_likes`);
    await runner.query(`DROP TABLE IF EXISTS ${s}.roadmap_items`);
  }
}
