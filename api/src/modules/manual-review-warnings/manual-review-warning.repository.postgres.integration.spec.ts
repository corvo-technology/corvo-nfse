import { randomUUID } from 'node:crypto';
import {
  createPostgresHarness,
  describePostgres,
  type PostgresHarness,
} from '@/modules/nfe/testing/postgres-harness';
import { ManualReviewWarningRepository } from './infra/manual-review-warning.repository';

const DAY = 86_400_000;

describePostgres('manual review warnings on PostgreSQL', () => {
  let h: PostgresHarness;
  let repo: ManualReviewWarningRepository;
  const now = new Date('2026-11-28T13:00:00Z');
  const daysAgo = (days: number) => new Date(now.getTime() - days * DAY);

  beforeAll(async () => {
    h = await createPostgresHarness('reviewwarn');
    repo = new ManualReviewWarningRepository(h.helper);
  }, 120000);

  afterAll(async () => {
    await h.close();
  });

  const addInvoice = async (
    inReviewDays: number | null,
    environment: 'test' | 'live' = 'live',
  ): Promise<string> => {
    const id = randomUUID();
    await h.admin.query(
      `INSERT INTO "${h.schema}".nfse_invoices (id, tenant_id, company_id, environment, status, idempotency_key, request_hash, customer_snapshot, service_snapshot, tax_snapshot, amount, competence_date, dps_number, last_error_message)
       VALUES ($1,$2,$3,$4,'manual_review',$5,repeat('a',64),'{}','{}','{}',100,'2026-01-01',7,'Sem resposta do portal')`,
      [
        id,
        h.tenantId,
        environment === 'live' ? h.liveCompanyId : h.companyId,
        environment,
        randomUUID(),
      ],
    );
    if (inReviewDays !== null)
      await h.admin.query(
        `INSERT INTO "${h.schema}".nfse_invoice_events (id, invoice_id, from_status, to_status, created_at) VALUES ($1,$2,'reconciliation_required','manual_review',$3)`,
        [randomUUID(), id, daysAgo(inReviewDays)],
      );
    return id;
  };

  const addNfe = async (
    inReviewDays: number,
    model: 55 | 65 = 55,
  ): Promise<string> => {
    const id = randomUUID();
    await h.admin.query(
      `INSERT INTO "${h.schema}".nfe_documents (id, tenant_id, company_id, environment, model, nat_op, id_dest, recipient, totals, payment, idempotency_key, request_hash, status, series, number)
       VALUES ($1,$2,$3,'live',$4,'Venda',1,'{}','{}','{}',$5,repeat('a',64),'manual_review',1,45)`,
      [id, h.tenantId, h.liveCompanyId, model, randomUUID()],
    );
    await h.admin.query(
      `INSERT INTO "${h.schema}".nfe_document_history (tenant_id, document_id, from_status, to_status, created_at) VALUES ($1,$2,'reconciliation_required','manual_review',$3)`,
      [h.tenantId, id, daysAgo(inReviewDays)],
    );
    return id;
  };

  const due = async () => repo.due(h.tenantId, 3, 25, now);
  const byId = (all: Awaited<ReturnType<typeof due>>, id: string) =>
    all.find((w) => w.documentId === id);

  it('lists live notes by how long they waited: nothing before 3 days, stage 1 from 3, stage 2 from 25', async () => {
    const young = await addInvoice(1);
    const first = await addInvoice(4);
    const last = await addInvoice(26);
    const test = await addInvoice(10, 'test');
    const unknown = await addInvoice(null);
    const nfe = await addNfe(5);
    const nfce = await addNfe(30, 65);

    const all = await due();

    expect(byId(all, young)).toBeUndefined();
    expect(byId(all, test)).toBeUndefined();
    expect(byId(all, unknown)).toBeUndefined();
    expect(byId(all, first)).toMatchObject({
      documentType: 'nfse',
      stage: 1,
      number: '7',
      reason: 'Sem resposta do portal',
    });
    expect(byId(all, last)).toMatchObject({ documentType: 'nfse', stage: 2 });
    expect(byId(all, nfe)).toMatchObject({
      documentType: 'nfe',
      stage: 1,
      number: '45',
    });
    expect(byId(all, nfce)).toMatchObject({ documentType: 'nfce', stage: 2 });
  });

  it('a claim is taken once: the second one, from a re-run or another worker, gets false and the note is no longer due', async () => {
    const id = await addInvoice(4);
    const warning = byId(await due(), id);
    expect(warning).toBeDefined();
    if (!warning) return;

    expect(await repo.claim(h.tenantId, warning)).toBe(true);
    expect(await repo.claim(h.tenantId, warning)).toBe(false);
    expect(byId(await due(), id)).toBeUndefined();
  });

  it('giving the claim back makes the note due again', async () => {
    const id = await addInvoice(4);
    const warning = byId(await due(), id);
    if (!warning) throw new Error('not due');
    await repo.claim(h.tenantId, warning);
    await repo.release(h.tenantId, warning);
    expect(byId(await due(), id)).toBeDefined();
  });

  it('each stage is warned once: stage 1 claimed does not hide stage 2 later', async () => {
    const id = await addInvoice(4);
    const stage1 = byId(await due(), id);
    if (!stage1) throw new Error('not due');
    await repo.claim(h.tenantId, stage1);
    // 22 days later the same stay in review is 26 days old.
    const later = await repo.due(
      h.tenantId,
      3,
      25,
      new Date(now.getTime() + 22 * DAY),
    );
    expect(byId(later, id)).toMatchObject({ stage: 2 });
  });

  it('a note that enters review again is a new stay and warned again', async () => {
    const id = await addInvoice(4);
    const before = byId(await due(), id);
    if (!before) throw new Error('not due');
    await repo.claim(h.tenantId, before);
    await h.admin.query(
      `INSERT INTO "${h.schema}".nfse_invoice_events (id, invoice_id, from_status, to_status, created_at) VALUES ($1,$2,'reconciliation_required','manual_review',$3)`,
      [randomUUID(), id, daysAgo(3.5)],
    );
    expect(byId(await due(), id)).toBeDefined();
  });

  it('only sees the notes of its own workspace', async () => {
    await addInvoice(10);
    expect(await repo.due(randomUUID(), 3, 25, now)).toEqual([]);
  });
});
