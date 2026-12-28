import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Requests of the public on-premises setup page. A platform table (sales contacts of Corvo, not tenant
 * data, so, like roadmap_items, no RLS and no foreign keys), read only by the platform admin.
 * No IP address and no Turnstile token are stored.
 */
export class CreateImplementationRequests1798400000000 implements MigrationInterface {
  private schema(runner: QueryRunner): string {
    const options = runner.connection.options;
    return runner.connection.driver.escape(
      'schema' in options ? (options.schema ?? 'corvo') : 'corvo',
    );
  }

  async up(runner: QueryRunner): Promise<void> {
    const s = this.schema(runner);
    await runner.query(`
      CREATE TABLE IF NOT EXISTS ${s}.implementation_requests (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        created_at timestamptz NOT NULL DEFAULT now(),
        name varchar(100) NOT NULL,
        company varchar(120) NOT NULL,
        email varchar(254) NOT NULL,
        whatsapp varchar(11),
        issues varchar(8)[] NOT NULL,
        volume varchar(20),
        server varchar(10),
        status varchar(12) NOT NULL DEFAULT 'new',
        status_changed_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT ck_implementation_requests_status CHECK (status IN ('new', 'talking', 'won', 'discarded'))
      )
    `);
    await runner.query(
      `CREATE INDEX IF NOT EXISTS idx_implementation_requests_created ON ${s}.implementation_requests (created_at DESC, id DESC)`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(
      `DROP TABLE IF EXISTS ${this.schema(runner)}.implementation_requests`,
    );
  }
}
