/* eslint-disable @typescript-eslint/no-unsafe-member-access,@typescript-eslint/no-unsafe-return,@typescript-eslint/no-unsafe-assignment -- raw SQL responses are untyped */
import { randomUUID } from 'node:crypto';
import { runWithTenant } from '@/infra/persistence/typeorm/tenant-context.storage';
import { AddNoteQuotasByType1798300000000 } from '@/infra/database/migrations/1798300000000-AddNoteQuotasByType';
import { entityDrift } from '@/infra/database/testing/entity-drift';
import { TypeOrmCreditTransactionRepository } from '@/modules/credits/infra/typeorm-credit-transaction.repository';
import { DocumentCreditLedger } from '@/modules/fiscal-core/application/document-credit-ledger';
import type { DocumentRef } from '@/modules/fiscal-core/domain/document-type';
import { Invoice } from '@/modules/invoice/domain/invoice';
import { TypeOrmInvoiceRepository } from '@/modules/invoice/infra/typeorm-invoice.repository';
import { MonitorFindingsRepository } from '@/modules/monitoring/monitor-findings.repository';
import { MonitorService } from '@/modules/monitoring/monitor.service';
import { NfeDocument } from '@/modules/nfe/domain/nfe-document';
import { TypeOrmNfeDocumentRepository } from '@/modules/nfe/infra/typeorm-nfe-document.repository';
import { documentParams } from '@/modules/nfe/testing/document-fixture';
import {
  createPostgresHarness,
  describePostgres,
  type PostgresHarness,
} from '@/modules/nfe/testing/postgres-harness';
import { BillingUsageService } from './application/billing-usage.service';
import { TypeOrmBillingRepository } from './infra/typeorm-billing.repository';

const DAY = 86_400_000;

type Kind = 'nfse' | 'nfe';
type PlanShape = { services: number; products: number; unlimited?: boolean };

describePostgres('note quotas by type on PostgreSQL', () => {
  let h: PostgresHarness;
  let repository: TypeOrmBillingRepository;
  let usage: BillingUsageService;
  let ledger: DocumentCreditLedger;
  let nfes: TypeOrmNfeDocumentRepository;
  let invoices: TypeOrmInvoiceRepository;
  const q = (sql: string, args: unknown[] = []) => h.admin.query(sql, args);
  const t = (name: string) => `"${h.schema}"."${name}"`;

  beforeAll(async () => {
    h = await createPostgresHarness('note_quotas');
    await q(
      `UPDATE ${t('plans')} SET monthly_credit_allowance = 0, product_note_allowance = 0 WHERE slug = 'free'`,
    );
    repository = new TypeOrmBillingRepository(h.runtime, h.transactions);
    usage = new BillingUsageService(repository);
    ledger = new DocumentCreditLedger(
      usage,
      new TypeOrmCreditTransactionRepository(h.helper),
    );
    nfes = new TypeOrmNfeDocumentRepository(h.helper);
    invoices = new TypeOrmInvoiceRepository(h.helper);
  }, 180_000);
  afterAll(async () => h?.close());

  async function plan(shape: PlanShape) {
    const slug = `p-${randomUUID().slice(0, 8)}`;
    const id = randomUUID();
    await q(
      `INSERT INTO ${t('plans')} (id,slug,name,monthly_credit_allowance,product_note_allowance,unlimited_notes,credit_unit_price_cents,daily_limit)
       VALUES ($1,$2,'Plano',$3,$4,$5,99,NULL)`,
      [id, slug, shape.services, shape.products, !!shape.unlimited],
    );
    return { id, slug };
  }

  /** A workspace with a live company, a plan paid for 20 more days and some avulsos. */
  async function workspace(shape: PlanShape, avulso = 0) {
    const tenant = randomUUID();
    const { id } = await plan(shape);
    await q(`INSERT INTO ${t('tenants')} (id, plan_id) VALUES ($1, $2)`, [
      tenant,
      id,
    ]);
    await q(
      `INSERT INTO ${t('tenant_billing')} (tenant_id, stripe_status, paid_until, current_period_start, current_period_end) VALUES ($1,'active',$2,$3,$2)`,
      [
        tenant,
        new Date(Date.now() + 20 * DAY),
        new Date(Date.now() - 10 * DAY),
      ],
    );
    if (avulso) await give(tenant, avulso);
    await company(tenant);
    return tenant;
  }
  const companies = new Map<string, string>();
  async function company(tenant: string) {
    const id = randomUUID();
    companies.set(tenant, id);
    await q(
      `INSERT INTO ${t('nfse_companies')} (id,tenant_id,legal_name,tax_id,environment) VALUES ($1,$2,'Fixture','11222333000181','live')`,
      [id, tenant],
    );
  }
  async function shared(payer: string, monthlyLimit: number | null) {
    const tenant = randomUUID();
    await q(
      `INSERT INTO ${t('tenants')} (id, plan_id, billing_tenant_id, monthly_note_limit) VALUES ($1, (SELECT id FROM ${t('plans')} WHERE slug = 'free'), $2, $3)`,
      [tenant, payer, monthlyLimit],
    );
    await company(tenant);
    return tenant;
  }
  const give = (tenant: string, units: number) =>
    q(
      `INSERT INTO ${t('credit_transactions')} (tenant_id, amount, type, source) VALUES ($1,$2,'bonus','bonus')`,
      [tenant, units],
    );
  const setPlan = async (tenant: string, shape: PlanShape) => {
    const { id } = await plan(shape);
    await q(`UPDATE ${t('tenants')} SET plan_id = $2 WHERE id = $1`, [
      tenant,
      id,
    ]);
  };
  const lapse = (tenant: string) =>
    q(
      `UPDATE ${t('tenant_billing')} SET stripe_status = 'canceled', paid_until = $2 WHERE tenant_id = $1`,
      [tenant, new Date(Date.now() - 30 * DAY)],
    );

  const inBillingLock = <T>(tenant: string, work: () => Promise<T>) =>
    runWithTenant(tenant, () =>
      h.unitOfWork.execute(() => repository.locked(tenant, work)),
    );

  async function document(tenant: string, kind: Kind): Promise<DocumentRef> {
    const companyId = companies.get(tenant)!;
    return runWithTenant(tenant, async () => {
      if (kind === 'nfe') {
        const doc = NfeDocument.create(
          documentParams({
            tenantId: tenant,
            companyId,
            environment: 'live',
          }),
        );
        await nfes.insert(doc);
        return {
          type: 'nfe',
          id: doc.id,
          tenantId: tenant,
          environment: 'live',
        };
      }
      const invoice = Invoice.create(
        {
          companyId,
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
      await invoices.insert(invoice, tenant);
      return {
        type: 'nfse',
        id: invoice.id,
        tenantId: tenant,
        environment: 'live',
      };
    });
  }
  async function issue(tenant: string, kind: Kind): Promise<DocumentRef> {
    const ref = await document(tenant, kind);
    await inBillingLock(tenant, () => ledger.reserve(ref));
    return ref;
  }
  async function issueMany(tenant: string, kind: Kind, count: number) {
    const refs: DocumentRef[] = [];
    for (let i = 0; i < count; i++) refs.push(await issue(tenant, kind));
    return refs;
  }
  const finish = (ref: DocumentRef, to: 'authorized' | 'rejected') =>
    inBillingLock(ref.tenantId, () => ledger.settle(ref, 'processing', to));
  const outcome = (work: Promise<unknown>) =>
    work.then(
      () => 'accepted',
      (error: { code?: string; message?: string }) =>
        error.code ?? error.message,
    );

  /** What the workspace has left, read as the API reads it. */
  async function state(tenant: string) {
    const status = await runWithTenant(tenant, () => usage.status(tenant));
    return {
      services: status.services.used + status.services.reserved,
      products: status.products.used + status.products.reserved,
      pack: status.packRemaining,
      avulso: status.avulsoBalance,
      emitted: status.emitted,
    };
  }

  it('keeps the entities and the migrations in step', async () => {
    expect(await entityDrift(h.admin)).toEqual([]);
  });

  it('spends only the quota of the type issued', async () => {
    const tenant = await workspace({ services: 2, products: 3 });
    await issue(tenant, 'nfse');
    expect(await state(tenant)).toMatchObject({ services: 1, products: 0 });
    await issue(tenant, 'nfe');
    expect(await state(tenant)).toMatchObject({ services: 1, products: 1 });
  });

  it('runs out of product notes without touching service notes, and the reverse', async () => {
    const a = await workspace({ services: 2, products: 1 });
    await issue(a, 'nfe');
    await expect(outcome(issue(a, 'nfe'))).resolves.toBe(
      'monthly_limit_exceeded',
    );
    await expect(issue(a, 'nfe')).rejects.toThrow(/NF-e\/NFC-e/);
    await issueMany(a, 'nfse', 2);
    expect(await state(a)).toMatchObject({ services: 2, products: 1 });

    const b = await workspace({ services: 1, products: 2 });
    await issue(b, 'nfse');
    await expect(issue(b, 'nfse')).rejects.toThrow(/NFS-e/);
    await issueMany(b, 'nfe', 2);
    expect(await state(b)).toMatchObject({ services: 1, products: 2 });
  });

  it('opens a pack of 10 with one avulso, and the 11th note opens another', async () => {
    const tenant = await workspace({ services: 0, products: 0 }, 2);
    await issue(tenant, 'nfe');
    expect(await state(tenant)).toMatchObject({ pack: 9, avulso: 1 });
    await issueMany(tenant, 'nfe', 9);
    expect(await state(tenant)).toMatchObject({ pack: 0, avulso: 1 });
    await issue(tenant, 'nfe');
    expect(await state(tenant)).toMatchObject({
      pack: 9,
      avulso: 0,
      emitted: 11,
    });
    // What is left of the pack keeps paying product notes, never service ones.
    await expect(outcome(issue(tenant, 'nfse'))).resolves.toBe(
      'monthly_limit_exceeded',
    );
  });

  it('gives a unit back to the quota or to the pack it came from', async () => {
    const tenant = await workspace({ services: 1, products: 1 }, 1);
    const fromQuota = await issue(tenant, 'nfe');
    const fromPack = await issue(tenant, 'nfe');
    const service = await issue(tenant, 'nfse');
    expect(await state(tenant)).toMatchObject({
      products: 1,
      pack: 9,
      avulso: 0,
    });
    await finish(fromPack, 'rejected');
    await finish(fromPack, 'rejected');
    // The pack is full again and stays a pack: the avulso does not come back.
    expect(await state(tenant)).toMatchObject({ pack: 10, avulso: 0 });
    await finish(fromQuota, 'rejected');
    await finish(service, 'rejected');
    expect(await state(tenant)).toMatchObject({
      services: 0,
      products: 0,
      pack: 10,
      avulso: 0,
      emitted: 0,
    });
    const confirmed = await issue(tenant, 'nfe');
    await finish(confirmed, 'authorized');
    expect(await state(tenant)).toMatchObject({ products: 1, pack: 10 });
  });

  it('does not pass the quota with notes issued at the same time', async () => {
    for (const kind of ['nfse', 'nfe'] as const) {
      const tenant = await workspace({ services: 2, products: 2 });
      const refs = await Promise.all(
        Array.from({ length: 5 }, () => document(tenant, kind)),
      );
      const results = await Promise.all(
        refs.map((ref) =>
          outcome(inBillingLock(tenant, () => ledger.reserve(ref))),
        ),
      );
      expect(results.filter((r) => r === 'accepted')).toHaveLength(2);
    }
  });

  it('opens a single pack for notes issued at the same time', async () => {
    const tenant = await workspace({ services: 0, products: 0 }, 3);
    const refs = await Promise.all(
      Array.from({ length: 5 }, () => document(tenant, 'nfe')),
    );
    await Promise.all(
      refs.map((ref) => inBillingLock(tenant, () => ledger.reserve(ref))),
    );
    expect(await state(tenant)).toMatchObject({ pack: 5, avulso: 2 });
  });

  it('never blocks nor spends anything on an unlimited plan, and still counts', async () => {
    const empty = await workspace({
      services: 0,
      products: 0,
      unlimited: true,
    });
    await issueMany(empty, 'nfse', 3);
    await issueMany(empty, 'nfe', 3);
    expect(await state(empty)).toMatchObject({
      services: 3,
      products: 3,
      avulso: 0,
      emitted: 6,
    });

    const rich = await workspace(
      { services: 0, products: 0, unlimited: true },
      4,
    );
    await issue(rich, 'nfse');
    const note = await issue(rich, 'nfe');
    expect(await state(rich)).toMatchObject({ avulso: 4, pack: 0 });
    await finish(note, 'rejected');
    expect(await state(rich)).toMatchObject({ products: 0, emitted: 1 });
  });

  it('goes back to the rules without a plan when an unlimited plan lapses', async () => {
    const tenant = await workspace(
      { services: 1200, products: 0, unlimited: true },
      2,
    );
    await issue(tenant, 'nfse');
    await lapse(tenant);
    await issue(tenant, 'nfse');
    await issue(tenant, 'nfe');
    expect(await state(tenant)).toMatchObject({ avulso: 0, pack: 9 });
    await expect(outcome(issue(tenant, 'nfse'))).resolves.toBe('plan_blocked');
    const status = await runWithTenant(tenant, () => usage.status(tenant));
    expect(status).toMatchObject({
      unlimited: false,
      blocked: true,
      services: { remaining: 0 },
    });
  });

  it('spends an unlimited payer from a shared workspace, up to its monthly limit', async () => {
    const payer = await workspace(
      { services: 0, products: 0, unlimited: true },
      5,
    );
    const limited = await shared(payer, 3);
    const free = await shared(payer, null);
    await issue(limited, 'nfse');
    const note = await issue(limited, 'nfe');
    await issue(limited, 'nfe');
    for (const kind of ['nfse', 'nfe'] as const)
      await expect(outcome(issue(limited, kind))).resolves.toBe(
        'workspace_limit_reached',
      );
    await issueMany(free, 'nfe', 4);
    // The payer counts everything and spends no avulso.
    expect(await state(payer)).toMatchObject({
      services: 1,
      products: 6,
      avulso: 5,
      pack: 0,
      emitted: 7,
    });
    const own = await runWithTenant(limited, () => usage.status(limited));
    expect(own.services).toMatchObject({ used: 0, reserved: 1 });
    expect(own.products).toMatchObject({ used: 0, reserved: 2 });
    await finish(note, 'rejected');
    expect(await state(payer)).toMatchObject({ products: 5, emitted: 6 });
    await expect(outcome(issue(limited, 'nfe'))).resolves.toBe('accepted');
  });

  it('spends the packs of the payer from a shared workspace', async () => {
    const payer = await workspace({ services: 0, products: 0 }, 1);
    const child = await shared(payer, null);
    const note = await issue(child, 'nfe');
    await issue(payer, 'nfe');
    expect(await state(payer)).toMatchObject({ pack: 8, avulso: 0 });
    await finish(note, 'rejected');
    expect(await state(payer)).toMatchObject({ pack: 9, avulso: 0 });
  });

  it('follows the plan up and down', async () => {
    const tenant = await workspace({ services: 1, products: 1 });
    await issue(tenant, 'nfse');
    await expect(outcome(issue(tenant, 'nfse'))).resolves.toBe(
      'monthly_limit_exceeded',
    );
    await setPlan(tenant, { services: 0, products: 0, unlimited: true });
    await issueMany(tenant, 'nfse', 2);
    await issueMany(tenant, 'nfe', 2);
    await setPlan(tenant, { services: 3, products: 1 });
    await issueMany(tenant, 'nfse', 3);
    await issue(tenant, 'nfe');
    await expect(outcome(issue(tenant, 'nfe'))).resolves.toBe(
      'monthly_limit_exceeded',
    );
  });

  it('takes a batch that mixes the types, each from its own quota', async () => {
    const tenant = await workspace({ services: 2, products: 2 }, 1);
    const kinds: Kind[] = ['nfse', 'nfe', 'nfse', 'nfe', 'nfse', 'nfe', 'nfe'];
    const results: unknown[] = [];
    for (const kind of kinds) results.push(await outcome(issue(tenant, kind)));
    // The third service note takes the only avulso, so the pack cannot be opened after it.
    expect(results).toEqual([
      'accepted',
      'accepted',
      'accepted',
      'accepted',
      'accepted',
      'monthly_limit_exceeded',
      'monthly_limit_exceeded',
    ]);
    expect(await state(tenant)).toMatchObject({
      services: 2,
      products: 2,
      avulso: 0,
      pack: 0,
    });
  });

  it('keeps a period opened by the previous version working', async () => {
    const tenant = await workspace({ services: 1, products: 1 });
    await state(tenant);
    // As the previous version inserts it: without the new columns.
    await q(
      `UPDATE ${t('billing_usage_periods')} SET product_included = NULL, unlimited = NULL WHERE tenant_id = $1`,
      [tenant],
    );
    await issue(tenant, 'nfe');
    const [period] = await q(
      `SELECT product_included, unlimited FROM ${t('billing_usage_periods')} WHERE tenant_id = $1`,
      [tenant],
    );
    expect(period).toEqual({ product_included: 1, unlimited: false });
  });

  it('reports an unlimited account above fair use once per period', async () => {
    const payer = await workspace({
      services: 0,
      products: 0,
      unlimited: true,
    });
    const child = await shared(payer, null);
    await issue(payer, 'nfse');
    await issue(child, 'nfse');
    await issue(payer, 'nfe');
    await issue(child, 'nfe');

    const sent: Array<{ to: string; text: string }> = [];
    const monitor = new MonitorService(
      {
        get: (key: string) =>
          ({
            MONITOR_ENABLED: true,
            MONITOR_ALERT_EMAILS: 'dono@example.com',
            MONITOR_FAIR_USE_NOTES: 3,
            PAYMENT_ALLOWED_PROVIDERS: 'stripe',
            DEPLOYMENT_MODE: 'cloud',
          })[key],
      } as never,
      {
        run: <T>(work: (query: unknown) => Promise<T>) =>
          work((sql: string, params: unknown[]) => q(sql, params)),
      } as never,
      new MonitorFindingsRepository(h.admin),
      {
        enqueueNotice: (to: string, email: { text: string }) => {
          sent.push({ to, text: email.text });
          return Promise.resolve();
        },
      } as never,
      h.admin,
    );
    const about = () =>
      sent.filter((mail) => mail.text.includes('uso_justo_ultrapassado'));
    const noon = (daysAhead: number) => {
      const date = new Date(Date.now() + daysAhead * DAY);
      date.setUTCHours(15, 0, 0, 0);
      return date;
    };
    for (let day = 0; day < 4; day++) await monitor.run(noon(day));
    expect(about()).toHaveLength(1);
    expect(about()[0].to).toBe('dono@example.com');
    expect(about()[0].text).toContain(payer);
    const found = await q(
      `SELECT resolved_at FROM ${t('monitor_findings')} WHERE code = 'uso_justo_ultrapassado' AND target_key = $1`,
      [payer],
    );
    expect(found).toEqual([{ resolved_at: null }]);
    // Nothing is refused because of it.
    await expect(outcome(issue(payer, 'nfe'))).resolves.toBe('accepted');
  });

  it('migrates down and up again with a period open, without lowering anything', async () => {
    const migration = new AddNoteQuotasByType1798300000000();
    const tenant = randomUUID();
    await q(`INSERT INTO ${t('tenants')} (id) VALUES ($1)`, [tenant]);
    for (const slug of ['solo', 'empresa', 'escala'])
      await q(
        `INSERT INTO ${t('plans')} (id,slug,name,monthly_credit_allowance,credit_unit_price_cents)
         VALUES ($1,$2,$2,$3,99) ON CONFLICT (slug) DO UPDATE SET monthly_credit_allowance = $3`,
        [randomUUID(), slug, { solo: 100, empresa: 600, escala: 1200 }[slug]],
      );
    const runner = h.admin.createQueryRunner();
    try {
      await migration.down(runner);
      for (const [slug, included] of [
        ['solo', 100],
        ['empresa', 600],
        ['escala', 1200],
      ] as const)
        await q(
          `INSERT INTO ${t('billing_usage_periods')} (tenant_id,plan_slug,period_start,period_end,included,authorized,reserved)
           VALUES ($1,$2,$3,$4,$5,40,2)`,
          [
            tenant,
            slug,
            new Date(Date.now() - DAY),
            new Date(Date.now() + DAY),
            included,
          ],
        );
      await give(tenant, 7);
      await migration.up(runner);
      expect(
        await q(
          `SELECT plan_slug, included, authorized, reserved, product_included, unlimited
             FROM ${t('billing_usage_periods')} WHERE tenant_id = $1 ORDER BY included, plan_slug`,
          [tenant],
        ),
      ).toEqual(
        [
          ['solo', 100, 500, false],
          ['empresa', 1200, 4000, false],
          ['escala', 1200, 0, true],
        ].map(([plan_slug, included, product_included, unlimited]) => ({
          plan_slug,
          included,
          authorized: 40,
          reserved: 2,
          product_included,
          unlimited,
        })),
      );
      const [balance] = await q(
        `SELECT SUM(amount)::int AS n FROM ${t('credit_transactions')} WHERE tenant_id = $1`,
        [tenant],
      );
      expect(balance.n).toBe(7);
      // Down again: the columns go, the allowance already given stays.
      await migration.down(runner);
      const rows = await q(
        `SELECT included FROM ${t('billing_usage_periods')} WHERE tenant_id = $1 AND plan_slug = 'empresa'`,
        [tenant],
      );
      expect(rows).toEqual([{ included: 1200 }]);
      await migration.up(runner);
      expect(await entityDrift(h.admin)).toEqual([]);
    } finally {
      await runner.release();
    }
  });
});
