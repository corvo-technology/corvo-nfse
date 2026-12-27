/* eslint-disable @typescript-eslint/no-unsafe-member-access,@typescript-eslint/no-unsafe-return,@typescript-eslint/no-unsafe-assignment -- raw SQL responses are untyped */
import { randomUUID } from 'node:crypto';
import { getDatabaseScope } from '@/infra/persistence/typeorm/tenant-context.storage';
import { runWithTenant } from '@/infra/persistence/typeorm/tenant-context.storage';
import type { CachePort } from '@/infra/redis/cache.port';
import { AddSharedWorkspacePlan1797500000000 } from '@/infra/database/migrations/1797500000000-AddSharedWorkspacePlan';
import { AddWorkspaceExternalIdAndDeliveryWorkspace1797600000000 } from '@/infra/database/migrations/1797600000000-AddWorkspaceExternalIdAndDeliveryWorkspace';
import { entityDrift } from '@/infra/database/testing/entity-drift';
import { TypeOrmCreditTransactionRepository } from '@/modules/credits/infra/typeorm-credit-transaction.repository';
import { InvoiceLifecycleService } from '@/modules/invoice/application/invoice-lifecycle.service';
import { OutboxService } from '@/modules/invoice/application/outbox.service';
import { Invoice } from '@/modules/invoice/domain/invoice';
import { InvoiceEvent } from '@/modules/invoice/domain/invoice-event';
import type { InvoiceStatus } from '@/modules/invoice/domain/invoice-status';
import { TypeOrmInvoiceEventRepository } from '@/modules/invoice/infra/typeorm-invoice-event.repository';
import { TypeOrmInvoiceRepository } from '@/modules/invoice/infra/typeorm-invoice.repository';
import { TypeOrmOutboxRepository } from '@/modules/invoice/infra/typeorm-outbox.repository';
import { createNfeStack } from '@/modules/nfe/testing/nfe-stack';
import {
  createPostgresHarness,
  describePostgres,
  type PostgresHarness,
} from '@/modules/nfe/testing/postgres-harness';
import { BillingUsageService } from './application/billing-usage.service';
import { TypeOrmBillingRepository } from './infra/typeorm-billing.repository';

const DAY = 86_400_000;

describePostgres('shared plan on PostgreSQL with row level security', () => {
  let h: PostgresHarness;
  let repository: TypeOrmBillingRepository;
  let usage: BillingUsageService;
  let lifecycle: InvoiceLifecycleService;
  const notices: Array<{ tenantId: string; kind: string }> = [];
  const q = (sql: string, args: unknown[] = []) => h.admin.query(sql, args);
  const t = (name: string) => `"${h.schema}"."${name}"`;

  beforeAll(async () => {
    h = await createPostgresHarness('shared_plan');
    await q(
      `INSERT INTO ${t('plans')} (id,slug,name,monthly_credit_allowance,credit_unit_price_cents,daily_limit) VALUES ($1,'solo','Solo',100,0,NULL)
       ON CONFLICT (slug) DO NOTHING`,
      [randomUUID()],
    );
    await q(
      `UPDATE ${t('plans')} SET monthly_credit_allowance = 0 WHERE slug = 'free'`,
    );
    repository = new TypeOrmBillingRepository(h.runtime, h.transactions);
    usage = new BillingUsageService(repository, {
      publishBestEffort: (event: {
        tenantId: string;
        notice: { kind: string };
      }) => notices.push({ tenantId: event.tenantId, kind: event.notice.kind }),
    } as never);
    lifecycle = new InvoiceLifecycleService(
      h.unitOfWork,
      { delete: jest.fn() } as unknown as CachePort,
      usage,
      repository,
      new OutboxService(new TypeOrmOutboxRepository(h.runtime, h.transactions)),
      new TypeOrmInvoiceRepository(h.helper),
      new TypeOrmInvoiceEventRepository(h.helper),
      new TypeOrmCreditTransactionRepository(h.helper),
    );
  }, 180_000);
  afterAll(async () => h?.close());
  beforeEach(() => (notices.length = 0));

  /** A paying workspace (quota notes in the period) and the workspaces that use its plan. */
  async function family(
    options: {
      quota?: number;
      products?: number;
      avulso?: number;
      limits?: (number | null)[];
    } = {},
  ) {
    const {
      quota = 10,
      products = 0,
      avulso = 0,
      limits = [null, null],
    } = options;
    const slug = `solo-${randomUUID().slice(0, 8)}`;
    await q(
      `INSERT INTO ${t('plans')} (id,slug,name,monthly_credit_allowance,product_note_allowance,credit_unit_price_cents,daily_limit) VALUES ($1,$2,'Solo',$3,$4,0,NULL)`,
      [randomUUID(), slug, quota, products],
    );
    const payer = randomUUID();
    await q(
      `INSERT INTO ${t('tenants')} (id, plan_id) VALUES ($1, (SELECT id FROM ${t('plans')} WHERE slug = $2))`,
      [payer, slug],
    );
    await q(
      `INSERT INTO ${t('tenant_billing')} (tenant_id, stripe_status, paid_until, current_period_start, current_period_end) VALUES ($1,'active',$2,$3,$2)`,
      [payer, new Date(Date.now() + 20 * DAY), new Date(Date.now() - 10 * DAY)],
    );
    const children = limits.map(() => randomUUID());
    for (const [index, child] of children.entries())
      await q(
        `INSERT INTO ${t('tenants')} (id, plan_id, billing_tenant_id, monthly_note_limit) VALUES ($1, (SELECT id FROM ${t('plans')} WHERE slug = 'free'), $2, $3)`,
        [child, payer, limits[index]],
      );
    const companies = new Map<string, string>();
    for (const tenant of [payer, ...children]) {
      const company = randomUUID();
      companies.set(tenant, company);
      await q(
        `INSERT INTO ${t('nfse_companies')} (id,tenant_id,legal_name,tax_id,environment) VALUES ($1,$2,'Fixture','11222333000181','live')`,
        [company, tenant],
      );
    }
    if (avulso)
      await q(
        `INSERT INTO ${t('credit_transactions')} (tenant_id, amount, type, source) VALUES ($1,$2,'bonus','bonus')`,
        [payer, avulso],
      );
    return { payer, children, companies };
  }
  type Family = Awaited<ReturnType<typeof family>>;

  const invoiceOf = (f: Family, tenant: string) =>
    Invoice.create(
      {
        companyId: f.companies.get(tenant)!,
        environment: 'live',
        customer: { taxId: '52998224725', name: 'Cliente Ficticio' },
        service: {
          description: 'Servico',
          code: '060101',
          municipalityCode: '3550308',
        },
        amount: 50,
        competenceDate: new Date('2026-10-13'),
      },
      tenant,
    );
  const queued = (invoice: Invoice) =>
    InvoiceEvent.create(invoice.id, null, 'queued');
  async function issue(f: Family, tenant: string) {
    const invoice = invoiceOf(f, tenant);
    await lifecycle.submit(invoice, queued(invoice), null);
    return invoice;
  }
  async function move(invoice: Invoice, ...states: InvoiceStatus[]) {
    for (const state of states)
      await lifecycle.transition(invoice, invoice.transitionTo(state));
  }
  const reject = (invoice: Invoice) => move(invoice, 'processing', 'rejected');

  /** authorized + reserved of the newest period of a workspace. */
  async function used(tenant: string) {
    const rows = await q(
      `SELECT authorized + reserved AS n FROM ${t('billing_usage_periods')} WHERE tenant_id = $1 ORDER BY period_start DESC LIMIT 1`,
      [tenant],
    );
    return Number(rows[0]?.n ?? 0);
  }
  const balance = async (tenant: string) =>
    Number(
      (
        await q(
          `SELECT COALESCE(SUM(amount),0) AS n FROM ${t('credit_transactions')} WHERE tenant_id = $1 AND source IN ('avulso','bonus')`,
          [tenant],
        )
      )[0].n,
    );
  /** As the application does: tenant scope first, then the transaction and the billing lock. */
  const inBillingLock = <T>(tenant: string, work: () => Promise<T>) =>
    runWithTenant(tenant, () =>
      h.unitOfWork.execute(() => repository.locked(tenant, work)),
    );
  const refusal = async (work: Promise<unknown>) =>
    work.then(
      () => 'accepted',
      (error: { code?: string }) => error.code,
    );
  const setLimit = (tenant: string, limit: number | null) =>
    q(`UPDATE ${t('tenants')} SET monthly_note_limit = $2 WHERE id = $1`, [
      tenant,
      limit,
    ]);

  it('keeps the entities and the migrations in step', async () => {
    expect(await entityDrift(h.admin)).toEqual([]);
  });

  it('shares one quota between the payer and two workspaces', async () => {
    const f = await family({ quota: 3 });
    const [a, b] = f.children;
    await issue(f, a);
    await issue(f, b);
    await issue(f, f.payer);
    expect(await used(f.payer)).toBe(3);
    expect(await used(a)).toBe(1);
    expect(await used(b)).toBe(1);
    for (const tenant of [a, b, f.payer])
      await expect(refusal(issue(f, tenant))).resolves.toBe(
        'monthly_limit_exceeded',
      );
    // The notice of an exhausted quota goes to the payer, never to a shared workspace.
    expect(notices).toEqual(
      Array(3).fill({ tenantId: f.payer, kind: 'credits-exhausted' }),
    );
    const [period] = await q(
      `SELECT p.period_start = (SELECT period_start FROM ${t('billing_usage_periods')} WHERE tenant_id = $2) AS same
         FROM ${t('billing_usage_periods')} p WHERE tenant_id = $1`,
      [a, f.payer],
    );
    expect(period.same).toBe(true);
  });

  it('stops at the workspace limit, which changes at once', async () => {
    const f = await family({ limits: [1] });
    const [child] = f.children;
    await issue(f, child);
    await expect(refusal(issue(f, child))).resolves.toBe(
      'workspace_limit_reached',
    );
    expect(await used(f.payer)).toBe(1);
    expect(notices).toContainEqual({
      tenantId: f.payer,
      kind: 'workspace-limit-reached',
    });
    await setLimit(child, 3);
    await issue(f, child);
    await setLimit(child, 1);
    await expect(refusal(issue(f, child))).resolves.toBe(
      'workspace_limit_reached',
    );
    await setLimit(child, null);
    await issue(f, child);
    expect(await used(child)).toBe(3);
  });

  it('falls back to the avulso balance, counted against the limit', async () => {
    const f = await family({ quota: 1, avulso: 5, limits: [3] });
    const [child] = f.children;
    for (let i = 0; i < 3; i++) await issue(f, child);
    await expect(refusal(issue(f, child))).resolves.toBe(
      'workspace_limit_reached',
    );
    expect(await used(f.payer)).toBe(1);
    expect(await used(child)).toBe(3);
    expect(await balance(f.payer)).toBe(3);
    // Nothing of the child counts as its own avulso.
    expect(await balance(child)).toBe(0);
    const debits = await q(
      `SELECT amount, description, reserved_invoice_id, metadata FROM ${t('credit_transactions')} WHERE tenant_id = $1 AND type = 'invoice_authorized'`,
      [f.payer],
    );
    expect(debits).toEqual(
      Array(2).fill({
        amount: -1,
        description: 'Nota de um workspace que usa este plano',
        reserved_invoice_id: null,
        metadata: null,
      }),
    );
  });

  it('gives back to what paid, once, and frees the limit', async () => {
    const f = await family({ quota: 1, avulso: 1, limits: [2] });
    const [child] = f.children;
    const fromPlan = await issue(f, child);
    const fromAvulso = await issue(f, child);
    expect([await used(f.payer), await balance(f.payer)]).toEqual([1, 0]);
    await reject(fromAvulso);
    expect([await used(f.payer), await balance(f.payer)]).toEqual([1, 1]);
    expect(await used(child)).toBe(1);
    // A limit changed in between does not change what goes back.
    await setLimit(child, 1);
    await move(fromPlan, 'processing', 'failed');
    expect([await used(f.payer), await balance(f.payer)]).toEqual([0, 1]);
    expect(await used(child)).toBe(0);
    // The same transition again is a no-op.
    await expect(
      lifecycle.transition(
        fromPlan,
        InvoiceEvent.create(fromPlan.id, 'processing', 'failed'),
      ),
    ).resolves.toBe(false);
    await inBillingLock(child, () =>
      usage.settle(fromAvulso.id, child, 'rejected'),
    );
    expect([await used(f.payer), await balance(f.payer)]).toEqual([0, 1]);
    await issue(f, child);
  });

  it('cancelled before authorization gives back; cancelling an authorized note does not', async () => {
    const f = await family({ quota: 5 });
    const [child] = f.children;
    const before = await issue(f, child);
    await move(before, 'cancelled');
    expect([await used(f.payer), await used(child)]).toEqual([0, 0]);
    const after = await issue(f, child);
    await move(after, 'processing', 'authorized', 'cancelling', 'cancelled');
    expect([await used(f.payer), await used(child)]).toEqual([1, 1]);
  });

  it('refunds the exact period after it rolled over', async () => {
    const f = await family({ quota: 5, limits: [null] });
    const [child] = f.children;
    const old = await issue(f, child);
    await q(
      `UPDATE ${t('tenant_billing')} SET current_period_start = $2, current_period_end = $3, paid_until = $3 WHERE tenant_id = $1`,
      [f.payer, new Date(Date.now() - DAY), new Date(Date.now() + 29 * DAY)],
    );
    await issue(f, child);
    await reject(old);
    for (const tenant of [f.payer, child]) {
      const periods: Array<{ n: number }> = await q(
        `SELECT authorized + reserved AS n FROM ${t('billing_usage_periods')} WHERE tenant_id = $1 ORDER BY period_start`,
        [tenant],
      );
      expect(periods.map((row) => row.n)).toEqual([0, 1]);
    }
  });

  it('fails like the payer once its plan lapsed', async () => {
    const f = await family({ quota: 5, avulso: 1 });
    const [child] = f.children;
    await q(
      `UPDATE ${t('tenant_billing')} SET stripe_status = 'canceled', paid_until = $2 WHERE tenant_id = $1`,
      [f.payer, new Date(Date.now() - 30 * DAY)],
    );
    await issue(f, child);
    expect([await used(f.payer), await balance(f.payer)]).toEqual([0, 0]);
    await expect(refusal(issue(f, child))).resolves.toBe('plan_blocked');
    const status = await usage.status(child);
    expect(status).toMatchObject({ blocked: true, included_remaining: 0 });
  });

  it('accepts only the part of a batch that fits', async () => {
    const f = await family({ quota: 10, limits: [2] });
    const [child] = f.children;
    const entries = [1, 2, 3, 4].map(() => {
      const invoice = invoiceOf(f, child);
      return { invoice, event: queued(invoice), requestHash: randomUUID() };
    });
    const outcomes = await lifecycle.submitBatch(child, entries);
    expect(outcomes.map((o) => (o.ok ? 'ok' : o.code))).toEqual([
      'ok',
      'ok',
      'ERROR_WORKSPACE_LIMIT_REACHED',
      'ERROR_WORKSPACE_LIMIT_REACHED',
    ]);
    expect([await used(f.payer), await used(child)]).toEqual([2, 2]);
  });

  it('never passes the quota with many workspaces issuing at once', async () => {
    const f = await family({ quota: 7, avulso: 4, limits: [null, null, null] });
    const tenants = [f.payer, ...f.children];
    const results = await Promise.all(
      Array.from({ length: 24 }, (_, i) =>
        refusal(issue(f, tenants[i % tenants.length])),
      ),
    );
    expect(results.filter((r) => r === 'accepted')).toHaveLength(11);
    expect(results.filter((r) => r !== 'accepted')).toEqual(
      Array(13).fill('monthly_limit_exceeded'),
    );
    expect(await used(f.payer)).toBe(7);
    expect(await balance(f.payer)).toBe(0);
  }, 60_000);

  it('keeps every workspace isolated and restores the scope, also after an error', async () => {
    const f = await family({ quota: 1, limits: [null, null] });
    const [child, sibling] = f.children;
    await issue(f, sibling);
    const seen = () =>
      h.transactions.getManager()!.query(
        `SELECT current_setting('app.current_tenant_id') AS scope,
             (SELECT count(*)::int FROM ${t('credit_transactions')} WHERE tenant_id <> $1) AS others,
             (SELECT count(*)::int FROM ${t('billing_usage_periods')} WHERE tenant_id <> $1) AS periods,
             (SELECT count(*)::int FROM ${t('tenant_billing')} WHERE tenant_id <> $1) AS billing,
             (SELECT count(*)::int FROM ${t('nfse_companies')} WHERE tenant_id <> $1) AS companies`,
        [child],
      );
    const own = [
      { scope: child, others: 0, periods: 0, billing: 0, companies: 0 },
    ];
    await repository.locked(child, async () => {
      expect(await seen()).toEqual(own);
      await expect(usage.reserve(child)).rejects.toMatchObject({
        code: 'monthly_limit_exceeded',
      });
      expect(await seen()).toEqual(own);
      expect(getDatabaseScope()?.tenantId).toBe(child);
      await expect(
        repository.asPayer(child, () => Promise.reject(new Error('boom'))),
      ).rejects.toThrow('boom');
      expect(await seen()).toEqual(own);
    });
    // A failed statement inside the payer's scope surfaces as itself.
    await expect(
      repository.asPayer(child, () =>
        h.transactions.getManager()!.query('SELECT 1/0'),
      ),
    ).rejects.toThrow('division by zero');
    await runWithTenant(child, async () => {
      for (const other of [f.payer, sibling])
        expect(() => repository.billing(other)).toThrow();
    });
    await expect(repository.asPayer(f.payer, async () => 1)).rejects.toThrow(
      'does not share a plan',
    );
  });

  it('the database refuses a limit without a payer and a payer that is itself', async () => {
    const id = randomUUID();
    await q(`INSERT INTO ${t('tenants')} (id) VALUES ($1)`, [id]);
    await expect(setLimit(id, 5)).rejects.toThrow(
      'ck_tenants_limit_needs_payer',
    );
    await expect(
      q(`UPDATE ${t('tenants')} SET billing_tenant_id = id WHERE id = $1`, [
        id,
      ]),
    ).rejects.toThrow('ck_tenants_billing_not_self');
  });

  it('works for NF-e and NFC-e through the document ledger', async () => {
    const f = await family({ products: 1, avulso: 1, limits: [null] });
    // The harness workspace, with its NF-e companies, now uses that payer.
    await q(`UPDATE ${t('tenants')} SET billing_tenant_id = $2 WHERE id = $1`, [
      h.tenantId,
      f.payer,
    ]);
    const stack = createNfeStack(h, { production: true });
    const first = await stack.intake.submit(
      h.tenantId,
      'live',
      stack.input('FAKE-100', 'live'),
      'shared-nfe-1',
    );
    const second = await stack.nfceIntake.submit(
      h.tenantId,
      'live',
      stack.nfceInput('FAKE-100', 'live'),
      'shared-nfce-1',
    );
    const products = async () => {
      const [period] = await q(
        `SELECT id FROM ${t('billing_usage_periods')} WHERE tenant_id = $1 ORDER BY period_start DESC LIMIT 1`,
        [f.payer],
      );
      return runWithTenant(f.payer, async () => ({
        quota: await repository.productUsage(f.payer, String(period.id)),
        pack: await repository.packBalance(f.payer),
      }));
    };
    // The first note takes the payer's quota, the second opens a pack with its avulso.
    expect(await products()).toEqual({
      quota: { authorized: 1, reserved: 0 },
      pack: 9,
    });
    expect([await used(f.payer), await balance(f.payer)]).toEqual([0, 0]);
    expect(await used(h.tenantId)).toBe(2);
    const settle = (type: 'nfe' | 'nfce', id: string, to: string) =>
      inBillingLock(h.tenantId, () =>
        stack.ledger.settle(
          { type, id, tenantId: h.tenantId, environment: 'live' },
          'processing',
          to,
        ),
      );
    // Back to the pack, never back to an avulso.
    await settle('nfce', second.id, 'denied');
    expect((await products()).pack).toBe(10);
    expect(await balance(f.payer)).toBe(0);
    await settle('nfe', first.id, 'discarded');
    await settle('nfe', first.id, 'discarded');
    expect(await products()).toEqual({
      quota: { authorized: 0, reserved: 0 },
      pack: 10,
    });
    expect(await used(h.tenantId)).toBe(0);
  });

  it('migrates down and up again', async () => {
    const migration = new AddSharedWorkspacePlan1797500000000();
    // The later migration indexes the payer column: it comes down first and goes back up last.
    const later = new AddWorkspaceExternalIdAndDeliveryWorkspace1797600000000();
    const runner = h.admin.createQueryRunner();
    const columns = async () =>
      Number(
        (
          await q(
            `SELECT count(*) AS n FROM information_schema.columns WHERE table_schema = $1
              AND column_name IN ('billing_tenant_id','monthly_note_limit','paid_by_tenant_id','paid_period_id','paid_transaction_id')`,
            [h.schema],
          )
        )[0].n,
      );
    try {
      await later.down(runner);
      await migration.down(runner);
      expect(await columns()).toBe(0);
      await migration.up(runner);
      expect(await columns()).toBe(5);
      await later.up(runner);
      expect(await entityDrift(h.admin)).toEqual([]);
    } finally {
      await runner.release();
    }
  });
});
