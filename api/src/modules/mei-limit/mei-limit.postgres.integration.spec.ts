import { randomUUID } from 'node:crypto';
import {
  createPostgresHarness,
  describePostgres,
  type PostgresHarness,
} from '@/modules/nfe/testing/postgres-harness';
import { CANCEL_EVENT_TYPES } from '@/modules/portal-sync/application/portal-event';
import { MeiLimitRepository } from './infra/mei-limit.repository';

const KEY_OF_COMPANY = '21113002200112223330001810000000000000026118000001';

describePostgres('MEI limit on PostgreSQL', () => {
  let h: PostgresHarness;
  let repo: MeiLimitRepository;

  beforeAll(async () => {
    h = await createPostgresHarness('meilimit');
    repo = new MeiLimitRepository(h.helper);
  }, 120000);

  afterAll(async () => {
    await h.close();
  });

  const revenue = (year = 2026, companyId = h.liveCompanyId) =>
    repo.revenue(h.tenantId, companyId, year, CANCEL_EVENT_TYPES);

  const addInvoice = async (
    amount: number,
    at: string,
    options: {
      status?: string;
      environment?: 'live' | 'test';
      accessKey?: string;
    } = {},
  ) => {
    const environment = options.environment ?? 'live';
    await h.admin.query(
      `INSERT INTO "${h.schema}".nfse_invoices (id, tenant_id, company_id, environment, status, idempotency_key, request_hash, customer_snapshot, service_snapshot, tax_snapshot, amount, competence_date, dps_number, issued_at, authorized_at, access_key)
       VALUES ($1,$2,$3,$4,$5,$6,repeat('a',64),'{}','{}','{}',$7,'2026-01-01',$8,$9,$9,$10)`,
      [
        randomUUID(),
        h.tenantId,
        environment === 'live' ? h.liveCompanyId : h.companyId,
        environment,
        options.status ?? 'authorized',
        randomUUID(),
        amount,
        Math.floor(Math.random() * 1e9),
        at,
        options.accessKey ?? null,
      ],
    );
  };

  const addNfe = async (
    vNF: string,
    at: string,
    model: 55 | 65 = 55,
    status = 'authorized',
  ) => {
    await h.admin.query(
      `INSERT INTO "${h.schema}".nfe_documents (id, tenant_id, company_id, environment, model, nat_op, id_dest, recipient, totals, payment, idempotency_key, request_hash, status, series, number, issued_at, authorized_at)
       VALUES ($1,$2,$3,'live',$4,'Venda',1,'{}',$5,'{}',$6,repeat('a',64),$7,1,$8,$9,$9)`,
      [
        randomUUID(),
        h.tenantId,
        h.liveCompanyId,
        model,
        JSON.stringify({ vNF }),
        randomUUID(),
        status,
        Math.floor(Math.random() * 1e9),
        at,
      ],
    );
  };

  const addPortalNote = (accessKey: string, amount: number, at: string) =>
    repo.recordPortalNote(h.tenantId, {
      companyId: h.liveCompanyId,
      environment: 'live',
      accessKey,
      issuerTaxId: '11222333000181',
      issuedAt: new Date(at),
      amount,
    });

  const addPortalEvent = async (accessKey: string, eventType: string) => {
    await h.admin.query(
      `INSERT INTO "${h.schema}".portal_documents (id, tenant_id, company_id, environment, nsu, access_key, document_type, event_type, xml, generated_at)
       VALUES ($1,$2,$3,'live',$4,$5,'EVENTO',$6,'<x/>',now())`,
      [
        randomUUID(),
        h.tenantId,
        h.liveCompanyId,
        Math.floor(Math.random() * 1e9),
        accessKey,
        eventType,
      ],
    );
  };

  it('A: counts authorized notes of Corvo, NFS-e by its value and NF-e/NFC-e by vNF, and leaves out cancelled, rejected and test notes', async () => {
    await addInvoice(1000, '2026-03-10T12:00:00Z');
    await addInvoice(500, '2026-03-11T12:00:00Z', { status: 'cancelled' });
    await addInvoice(500, '2026-03-11T12:00:00Z', { status: 'rejected' });
    await addInvoice(700, '2026-03-11T12:00:00Z', { environment: 'test' });
    await addNfe('250.50', '2026-04-01T12:00:00Z');
    await addNfe('49.50', '2026-04-02T12:00:00Z', 65);
    await addNfe('900.00', '2026-04-02T12:00:00Z', 55, 'cancelled');

    expect(await revenue()).toEqual({ corvo: 130000, portal: 0, manual: 0 });
  });

  it('counts by the calendar year of America/Sao_Paulo', async () => {
    // 02:59:59 UTC of January 1st is still December 31st in Sao Paulo (UTC-3).
    await addInvoice(10, '2027-01-01T02:59:59Z');
    // 03:00:00 UTC is already January 1st there.
    await addInvoice(20, '2027-01-01T03:00:00Z');
    expect((await revenue(2027)).corvo).toBe(2000);
    expect((await revenue(2026)).corvo).toBe(130000 + 1000);
  });

  it('B: counts the NFS-e of the portal that are not Corvo notes, once, and not the cancelled ones', async () => {
    const outside = KEY_OF_COMPANY.replace(/1$/, '2');
    const corvoNote = KEY_OF_COMPANY.replace(/1$/, '3');
    const cancelled = KEY_OF_COMPANY.replace(/1$/, '4');
    await addPortalNote(outside, 3000, '2026-05-01T12:00:00Z');
    await addPortalNote(outside, 3000, '2026-05-01T12:00:00Z');
    await addPortalNote(corvoNote, 800, '2026-05-02T12:00:00Z');
    await addInvoice(800, '2026-05-02T12:00:00Z', { accessKey: corvoNote });
    await addPortalNote(cancelled, 1200, '2026-05-03T12:00:00Z');
    await addPortalEvent(cancelled, CANCEL_EVENT_TYPES[0]);

    const result = await revenue();
    expect(result.portal).toBe(300000);
    // The Corvo note is counted once, in A.
    expect(result.corvo).toBe(130000 + 1000 + 80000);
  });

  it('B: only the company itself as provider counts: a note issued by another CNPJ is not stored', async () => {
    await repo.recordPortalNote(h.tenantId, {
      companyId: h.liveCompanyId,
      environment: 'live',
      accessKey: 'other',
      issuerTaxId: '99999999000191',
      issuedAt: new Date('2026-06-01T12:00:00Z'),
      amount: 5000,
    });
    expect((await revenue()).portal).toBe(300000);
  });

  it('C: the manual value of the year, replaced by the next one', async () => {
    await repo.setManualRevenue(h.tenantId, h.liveCompanyId, 2026, 1500.5);
    expect((await revenue()).manual).toBe(150050);
    await repo.setManualRevenue(h.tenantId, h.liveCompanyId, 2026, 0);
    expect((await revenue()).manual).toBe(0);
    expect((await revenue(2025)).manual).toBe(0);
  });

  it('a test company never has revenue: only the live environment counts', async () => {
    expect(await revenue(2026, h.companyId)).toEqual({
      corvo: 0,
      portal: 0,
      manual: 0,
    });
  });

  it('lists the live MEI companies of the workspace', async () => {
    expect(await repo.listLiveMeiCompanies(h.tenantId)).toEqual([]);
    await h.admin.query(
      `INSERT INTO "${h.schema}".company_fiscal_profiles (id, tenant_id, company_id, tax_regime, simple_national, valid_from, source, review_status)
       VALUES ($1,$2,$3,'MEI',true,'2026-01-01','company_api','approved')`,
      [randomUUID(), h.tenantId, h.liveCompanyId],
    );
    expect(await repo.listLiveMeiCompanies(h.tenantId)).toMatchObject([
      { id: h.liveCompanyId, legalName: 'Fixture', openingDate: null },
    ]);
  });

  it('a notice level is claimed once and can be given back', async () => {
    expect(await repo.claimNotice(h.tenantId, h.liveCompanyId, 2026, 80)).toBe(
      true,
    );
    expect(await repo.claimNotice(h.tenantId, h.liveCompanyId, 2026, 80)).toBe(
      false,
    );
    expect(await repo.claimNotice(h.tenantId, h.liveCompanyId, 2026, 100)).toBe(
      true,
    );
    expect(await repo.claimNotice(h.tenantId, h.liveCompanyId, 2027, 80)).toBe(
      true,
    );
    await repo.releaseNotice(h.tenantId, h.liveCompanyId, 2026, 80);
    expect(await repo.claimNotice(h.tenantId, h.liveCompanyId, 2026, 80)).toBe(
      true,
    );
  });

  it('only sees its own workspace', async () => {
    expect(
      await repo.revenue(
        randomUUID(),
        h.liveCompanyId,
        2026,
        CANCEL_EVENT_TYPES,
      ),
    ).toEqual({ corvo: 0, portal: 0, manual: 0 });
  });
});
