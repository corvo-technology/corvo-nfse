import { randomUUID } from 'node:crypto';
import {
  createPostgresHarness,
  describePostgres,
  type PostgresHarness,
} from '@/modules/nfe/testing/postgres-harness';
import { AddIssueAfterDaysToIntegrationRules1798500000000 } from './1798500000000-AddIssueAfterDaysToIntegrationRules';

describePostgres('issue_after_days on integration_rules', () => {
  let h: PostgresHarness;
  const column = () =>
    h.admin.query<Array<{ column_default: string; is_nullable: string }>>(
      `SELECT column_default, is_nullable FROM information_schema.columns
       WHERE table_schema = $1 AND table_name = 'integration_rules' AND column_name = 'issue_after_days'`,
      [h.schema],
    );

  beforeAll(async () => {
    h = await createPostgresHarness('issue_after_days');
  }, 180_000);
  afterAll(async () => h?.close());

  it('adds a column that defaults to 0 and only takes 0 to 30', async () => {
    expect(await column()).toEqual([
      { column_default: '0', is_nullable: 'NO' },
    ]);
    const connection = randomUUID();
    await h.admin.query(
      `INSERT INTO "${h.schema}".integration_connections (id, tenant_id, company_id, public_id, provider, environment, state, credentials_enc)
       VALUES ($1,$2,$3,'p','hotmart','test','draft','x')`,
      [connection, h.tenantId, h.companyId],
    );
    const insert = (days: string) =>
      h.admin.query(
        `INSERT INTO "${h.schema}".integration_rules (tenant_id, connection_id, external_product_id, service, send_email, allow_anonymous_customer, issue_after_days)
         VALUES ($1,$2,$3,'{}',false,false,${days})`,
        [h.tenantId, connection, `product-${days}`],
      );
    await insert('DEFAULT');
    await insert('30');
    await expect(insert('31')).rejects.toThrow(
      'ck_integration_rules_issue_after_days',
    );
    await expect(insert('-1')).rejects.toThrow(
      'ck_integration_rules_issue_after_days',
    );
  });

  it('goes down and up again', async () => {
    const migration = new AddIssueAfterDaysToIntegrationRules1798500000000();
    const runner = h.admin.createQueryRunner();
    try {
      await migration.down(runner);
      expect(await column()).toEqual([]);
      await migration.up(runner);
      expect(await column()).toHaveLength(1);
    } finally {
      await runner.release();
    }
  });
});
