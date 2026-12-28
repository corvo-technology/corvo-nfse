import { randomUUID } from 'node:crypto';
import { runWithTenant } from '@/infra/persistence/typeorm/tenant-context.storage';
import { CreditsService } from '@/modules/credits/application/credits.service';
import { TypeOrmCreditTransactionRepository } from '@/modules/credits/infra/typeorm-credit-transaction.repository';
import { DocumentCreditLedger } from '@/modules/fiscal-core/application/document-credit-ledger';
import type { DocumentRef } from '@/modules/fiscal-core/domain/document-type';
import { Invoice } from '@/modules/invoice/domain/invoice';
import { TypeOrmInvoiceRepository } from '@/modules/invoice/infra/typeorm-invoice.repository';
import { NfeDocument } from '@/modules/nfe/domain/nfe-document';
import { TypeOrmNfeDocumentRepository } from '@/modules/nfe/infra/typeorm-nfe-document.repository';
import { documentParams } from '@/modules/nfe/testing/document-fixture';
import {
  createPostgresHarness,
  describePostgres,
  type PostgresHarness,
} from '@/modules/nfe/testing/postgres-harness';
import { BillingUsageService } from './application/billing-usage.service';
import type { UsageEntry, UsageEntryFilter } from './domain/usage-entries';
import { TypeOrmBillingRepository } from './infra/typeorm-billing.repository';
import { UsageEntriesQuery } from './infra/typeorm-usage-entries.query';

const DAY = 86_400_000;
const ALL = { nfse: true, nfe: true };

type Kind = 'nfse' | 'nfe';
type PlanShape = { services: number; products: number; unlimited?: boolean };

describePostgres('usage statement on PostgreSQL', () => {
  let h: PostgresHarness;
  let repository: TypeOrmBillingRepository;
  let usage: BillingUsageService;
  let ledger: DocumentCreditLedger;
  let credits: CreditsService;
  let entries: UsageEntriesQuery;
  let nfes: TypeOrmNfeDocumentRepository;
  let invoices: TypeOrmInvoiceRepository;
  const q = (sql: string, args: unknown[] = []) => h.admin.query(sql, args);
  const t = (name: string) => `"${h.schema}"."${name}"`;
  const month = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
  })
    .format(new Date())
    .slice(0, 7);

  beforeAll(async () => {
    h = await createPostgresHarness('usage_entries');
    await q(
      `UPDATE ${t('plans')} SET monthly_credit_allowance = 0, product_note_allowance = 0 WHERE slug = 'free'`,
    );
    repository = new TypeOrmBillingRepository(h.runtime, h.transactions);
    usage = new BillingUsageService(repository);
    const rows = new TypeOrmCreditTransactionRepository(h.helper);
    ledger = new DocumentCreditLedger(usage, rows);
    credits = new CreditsService(
      {
        get: async () => null,
        set: async () => {},
        delete: async () => {},
      } as never,
      rows,
    );
    entries = new UsageEntriesQuery(h.runtime, h.transactions);
    nfes = new TypeOrmNfeDocumentRepository(h.helper);
    invoices = new TypeOrmInvoiceRepository(h.helper);
  }, 180_000);
  afterAll(async () => h?.close());

  const companies = new Map<string, string>();
  async function company(tenant: string) {
    const id = randomUUID();
    companies.set(tenant, id);
    await q(
      `INSERT INTO ${t('nfse_companies')} (id,tenant_id,legal_name,tax_id,environment) VALUES ($1,$2,'Fixture','11222333000181','live')`,
      [id, tenant],
    );
  }
  async function workspace(shape: PlanShape) {
    const tenant = randomUUID();
    const plan = randomUUID();
    await q(
      `INSERT INTO ${t('plans')} (id,slug,name,monthly_credit_allowance,product_note_allowance,unlimited_notes,credit_unit_price_cents,daily_limit)
       VALUES ($1,$2,'Plano',$3,$4,$5,99,NULL)`,
      [
        plan,
        `p-${plan.slice(0, 8)}`,
        shape.services,
        shape.products,
        !!shape.unlimited,
      ],
    );
    await q(`INSERT INTO ${t('tenants')} (id, plan_id) VALUES ($1, $2)`, [
      tenant,
      plan,
    ]);
    await q(
      `INSERT INTO ${t('tenant_billing')} (tenant_id, stripe_status, paid_until, current_period_start, current_period_end) VALUES ($1,'active',$2,$3,$2)`,
      [
        tenant,
        new Date(Date.now() + 20 * DAY),
        new Date(Date.now() - 10 * DAY),
      ],
    );
    await company(tenant);
    return tenant;
  }
  async function shared(payer: string) {
    const tenant = randomUUID();
    await q(
      `INSERT INTO ${t('tenants')} (id, plan_id, billing_tenant_id) VALUES ($1, (SELECT id FROM ${t('plans')} WHERE slug = 'free'), $2)`,
      [tenant, payer],
    );
    await company(tenant);
    return tenant;
  }

  async function document(
    tenant: string,
    kind: Kind,
    customer: string,
  ): Promise<DocumentRef> {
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
          customer: { taxId: '52998224725', name: customer },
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
  const inBillingLock = <T>(tenant: string, work: () => Promise<T>) =>
    runWithTenant(tenant, () =>
      h.unitOfWork.execute(() => repository.locked(tenant, work)),
    );
  async function issue(tenant: string, kind: Kind, customer = 'Cliente') {
    const ref = await document(tenant, kind, customer);
    await inBillingLock(tenant, () => ledger.reserve(ref));
    // Rows are ordered by their own millisecond timestamps.
    await new Promise((done) => setTimeout(done, 3));
    return ref;
  }
  const finish = (ref: DocumentRef, to: 'authorized' | 'rejected') =>
    inBillingLock(ref.tenantId, () => ledger.settle(ref, 'processing', to));
  const buy = (tenant: string, units: number, ref: string) =>
    runWithTenant(tenant, () => credits.grantAvulso(tenant, units, ref));

  const page = (
    tenant: string,
    options: {
      month?: string;
      kind?: UsageEntryFilter;
      limit?: number;
      cursor?: string;
    } = {},
    visible = ALL,
  ) => entries.page(tenant, { month, ...options }, visible);
  const all = async (tenant: string, kind?: UsageEntryFilter) =>
    (await page(tenant, { kind, limit: 200 })).data;
  const brief = (row: UsageEntry) => [
    row.kind,
    row.document?.type ?? null,
    row.balance,
    row.quantity,
    row.unit,
  ];
  const sum = (rows: UsageEntry[], match: (row: UsageEntry) => boolean) =>
    rows.filter(match).reduce((total, row) => total + row.quantity, 0);

  it('tells quota, avulsa, pack, give-back and purchase apart, and adds up', async () => {
    const tenant = await workspace({ services: 1, products: 1 });
    await buy(tenant, 12, 'woovi:fixture-1');
    const quota = await issue(tenant, 'nfse', 'Padaria Modelo');
    await finish(quota, 'authorized');
    const avulsa = await issue(tenant, 'nfse', 'Clínica Teste');
    await issue(tenant, 'nfe');
    const fromPack = await issue(tenant, 'nfe');
    await finish(avulsa, 'rejected');
    await finish(fromPack, 'rejected');

    const rows = await all(tenant);
    expect(rows.map(brief)).toEqual([
      ['returned', 'nfe', 'pack', 1, 'note'],
      ['returned', 'nfse', 'avulso', 1, 'avulso'],
      ['note', 'nfe', 'pack', -1, 'note'],
      ['pack', 'nfe', 'avulso', -1, 'avulso'],
      ['note', 'nfe', 'plan', -1, 'note'],
      ['note', 'nfse', 'avulso', -1, 'avulso'],
      ['note', 'nfse', 'plan', -1, 'note'],
      ['purchase', null, 'avulso', 12, 'avulso'],
    ]);
    // The pack says which note opened it; a returned row says which note came back.
    expect(rows[3].document?.id).toBe(fromPack.id);
    expect(rows[1].document).toMatchObject({
      id: avulsa.id,
      customer_name: 'Clínica Teste',
    });
    expect(rows[7].payment).toEqual({ method: 'pix', amount_cents: 1188 });
    expect(rows[6]).toMatchObject({
      payment: null,
      document: { id: quota.id, customer_name: 'Padaria Modelo' },
    });

    // The same numbers the rest of the system counts.
    const status = await runWithTenant(tenant, () => usage.status(tenant));
    expect(sum(rows, (row) => row.unit === 'avulso')).toBe(
      status.avulsoBalance,
    );
    const notes = (type: 'nfse' | 'nfe', balance: string) =>
      -sum(
        rows,
        (row) =>
          row.unit === 'note' &&
          row.document?.type === type &&
          row.balance === balance,
      );
    expect(notes('nfse', 'plan')).toBe(
      status.services.used + status.services.reserved,
    );
    expect(notes('nfe', 'plan')).toBe(
      status.products.used + status.products.reserved,
    );
    expect(10 - notes('nfe', 'pack')).toBe(status.packRemaining);

    expect((await all(tenant, 'used')).map((row) => row.kind)).toEqual([
      'note',
      'pack',
      'note',
      'note',
      'note',
    ]);
    expect((await all(tenant, 'returned')).map((row) => row.kind)).toEqual([
      'returned',
      'returned',
    ]);
    expect((await all(tenant, 'purchased')).map((row) => row.kind)).toEqual([
      'purchase',
    ]);
  });

  it('lists every note of an unlimited plan, spending no avulsa', async () => {
    const tenant = await workspace({
      services: 0,
      products: 0,
      unlimited: true,
    });
    await issue(tenant, 'nfse');
    await issue(tenant, 'nfe');
    expect((await all(tenant)).map(brief)).toEqual([
      ['note', 'nfe', 'plan', -1, 'note'],
      ['note', 'nfse', 'plan', -1, 'note'],
    ]);
  });

  it('shows courtesy notes without their reason', async () => {
    const tenant = await workspace({ services: 0, products: 0 });
    await runWithTenant(tenant, () =>
      credits.grantBonus(tenant, 3, 'motivo interno'),
    );
    const rows = await all(tenant);
    expect(rows.map(brief)).toEqual([
      ['courtesy', null, 'avulso', 3, 'avulso'],
    ]);
    expect(JSON.stringify(rows)).not.toContain('motivo interno');
  });

  it('never shows the payer anything about another workspace, nor the other way round', async () => {
    const payer = await workspace({ services: 1, products: 1 });
    await buy(payer, 5, 'stripe:fixture-2');
    const member = await shared(payer);
    // Service quota (no payer row), then avulsa, product quota, and a pack.
    await issue(member, 'nfse', 'Segredo Um');
    const paidByAvulsa = await issue(member, 'nfse', 'Segredo Dois');
    await issue(member, 'nfe');
    await issue(member, 'nfe');
    await finish(paidByAvulsa, 'rejected');

    const theirs = await all(payer);
    expect(theirs.map(brief)).toEqual([
      ['other_workspace_returned', null, 'avulso', 1, 'avulso'],
      ['other_workspace', null, 'pack', -1, 'note'],
      ['pack', null, 'avulso', -1, 'avulso'],
      ['other_workspace', null, 'plan', -1, 'note'],
      ['other_workspace', null, 'avulso', -1, 'avulso'],
      ['purchase', null, 'avulso', 5, 'avulso'],
    ]);
    expect(theirs.every((row) => row.document === null)).toBe(true);
    expect(JSON.stringify(theirs)).not.toMatch(/Segredo/);
    expect(theirs[5].payment).toEqual({ method: 'card', amount_cents: 495 });
    expect(sum(theirs, (row) => row.unit === 'avulso')).toBe(
      await repository.avulsoBalance(payer),
    );

    const own = await all(member);
    expect(own.map((row) => [row.kind, row.balance, row.quantity])).toEqual([
      ['returned', 'shared', 1],
      ['note', 'shared', -1],
      ['note', 'shared', -1],
      ['note', 'shared', -1],
      ['note', 'shared', -1],
    ]);
    expect(own.every((row) => row.unit === 'note' && !row.payment)).toBe(true);
    expect(await all(member, 'purchased')).toEqual([]);
  });

  it('keeps workspaces apart and withholds what the person may not open', async () => {
    const one = await workspace({ services: 3, products: 0 });
    const two = await workspace({ services: 3, products: 0 });
    await issue(one, 'nfse', 'Só do um');
    expect(await all(two)).toEqual([]);
    const [row] = (await page(one, {}, { nfse: false, nfe: true })).data;
    expect(row.document).toMatchObject({ id: null, customer_name: null });
  });

  it('cuts months at midnight in São Paulo', async () => {
    const tenant = await workspace({ services: 0, products: 0 });
    for (const [amount, at] of [
      [1, '2026-11-01T02:59:59.999Z'],
      [2, '2026-11-01T03:00:00Z'],
      [3, '2026-12-01T02:59:59.999999Z'],
      [4, '2026-12-01T03:00:00Z'],
    ] as const)
      await q(
        `INSERT INTO ${t('credit_transactions')} (tenant_id, amount, type, source, created_at) VALUES ($1,$2,'bonus','bonus',$3)`,
        [tenant, amount, at],
      );
    const amounts = async (value: string) =>
      (await page(tenant, { month: value })).data.map((row) => row.quantity);
    expect(await amounts('2026-10')).toEqual([1]);
    expect(await amounts('2026-11')).toEqual([3, 2]);
    expect(await amounts('2026-12')).toEqual([4]);
  });

  it('pages without repeating or skipping, ties and microseconds included', async () => {
    const tenant = await workspace({ services: 0, products: 0 });
    await q(
      `INSERT INTO ${t('credit_transactions')} (tenant_id, amount, type, source, created_at)
       SELECT $1, n, 'bonus', 'bonus', timestamptz '2026-11-10 12:00:00+00' + (n / 3) * interval '1 microsecond'
         FROM generate_series(1, 11) n`,
      [tenant],
    );
    const seen: number[] = [];
    let cursor: string | undefined;
    do {
      const result = await page(tenant, {
        month: '2026-11',
        limit: 4,
        cursor,
      });
      seen.push(...result.data.map((row) => row.quantity));
      cursor = result.pagination.nextCursor ?? undefined;
    } while (cursor);
    expect([...seen].sort((a, b) => a - b)).toEqual(
      Array.from({ length: 11 }, (_, i) => i + 1),
    );
    const first = await page(tenant, { month: '2026-11', limit: 4 });
    await expect(
      page(tenant, {
        month: '2026-10',
        limit: 4,
        cursor: first.pagination.nextCursor!,
      }),
    ).rejects.toMatchObject({ status: 400 });
  });
});
