import { randomUUID } from 'node:crypto';
import {
  createPostgresHarness,
  describePostgres,
  type PostgresHarness,
} from '@/modules/nfe/testing/postgres-harness';
import { TypeormInvoiceSummaries } from './typeorm-invoice-summaries';

describePostgres('TypeormInvoiceSummaries on PostgreSQL', () => {
  let h: PostgresHarness;
  let summaries: TypeormInvoiceSummaries;

  beforeAll(async () => {
    h = await createPostgresHarness('invsum');
    summaries = new TypeormInvoiceSummaries(h.helper);
  }, 120000);

  afterAll(async () => {
    await h.close();
  });

  const document = async (model: 55 | 65, number: number): Promise<string> => {
    const id = randomUUID();
    await h.admin.query(
      `INSERT INTO "${h.schema}".nfe_documents
         (id, tenant_id, company_id, environment, model, series, number, status, nat_op, id_dest, ind_final, ind_pres, recipient, totals, payment, transport, attempt, idempotency_key, request_hash)
       VALUES ($1,$2,$3,'test',$4,1,$5,'queued','Venda',1,1,1,'{}'::jsonb,'{}'::jsonb,'{}'::jsonb,'{}'::jsonb,1,gen_random_uuid()::text,'h')`,
      [id, h.tenantId, h.companyId, model, number],
    );
    return id;
  };

  it('shows model 55 as nfe and model 65 as nfce, and each type filters its own model', async () => {
    const nfe = await document(55, 1);
    const nfce = await document(65, 1);

    const both = await summaries.list(
      { types: ['nfe', 'nfce'], limit: 100 },
      h.tenantId,
      'test',
    );
    expect(
      Object.fromEntries(both.data.map((row) => [row.id, row.type])),
    ).toEqual({ [nfe]: 'nfe', [nfce]: 'nfce' });

    const onlyNfe = await summaries.list(
      { types: ['nfe'], limit: 100 },
      h.tenantId,
      'test',
    );
    expect(onlyNfe.data.map((row) => row.id)).toEqual([nfe]);

    const onlyNfce = await summaries.list(
      { types: ['nfce'], limit: 100 },
      h.tenantId,
      'test',
    );
    expect(onlyNfce.data.map((row) => row.id)).toEqual([nfce]);
  });

  it('filters by externalId (exact), of the tenant only', async () => {
    const a = await document(55, 10);
    const b = await document(65, 11);
    await h.admin.query(
      `UPDATE "${h.schema}".nfe_documents SET external_id = 'PED-7' WHERE id = ANY($1)`,
      [[a, b]],
    );
    const found = await summaries.list(
      { types: ['nfe', 'nfce'], externalId: 'PED-7', limit: 100 },
      h.tenantId,
      'test',
    );
    expect(found.data.map((row) => row.id).sort()).toEqual([a, b].sort());
    for (const text of ['PED-', 'ped-7', 'PED-7 ']) {
      const none = await summaries.list(
        { types: ['nfe', 'nfce'], externalId: text, limit: 100 },
        h.tenantId,
        'test',
      );
      expect(none.data).toEqual([]);
    }
    const otherTenant = await summaries.list(
      { types: ['nfe', 'nfce'], externalId: 'PED-7', limit: 100 },
      randomUUID(),
      'test',
    );
    expect(otherTenant.data).toEqual([]);
  });
  const nfse = async (values: {
    status?: string;
    key?: string;
    error?: string;
  }): Promise<string> => {
    const id = randomUUID();
    await h.admin.query(
      `INSERT INTO "${h.schema}".nfse_invoices
         (id, tenant_id, company_id, environment, status, customer_snapshot, service_snapshot, tax_snapshot, amount, competence_date, idempotency_key, last_error_code, last_error_message)
       VALUES ($1,$2,$3,'test',$4,'{"name":"Cliente Exemplo"}'::jsonb,'{"description":"Consultoria"}'::jsonb,'{}'::jsonb,10,'2026-12-01',$5,$6,$7)`,
      [
        id,
        h.tenantId,
        h.companyId,
        values.status ?? 'authorized',
        values.key ?? randomUUID(),
        values.error ?? null,
        values.error ?? null,
      ],
    );
    return id;
  };

  it('brings who each note is for, what it sold and why it was refused', async () => {
    const service = await nfse({ status: 'rejected', error: 'E001' });
    const sold = await document(55, 20);
    for (const [n, description] of [
      [2, 'Segundo item'],
      [1, 'Primeiro item'],
    ] as const)
      await h.admin.query(
        `INSERT INTO "${h.schema}".nfe_document_items
           (document_id, n_item, tenant_id, code, description, ncm, cfop, unit, quantity, unit_price, total, origin, csosn, pis_cst, cofins_cst)
         VALUES ($1,$2,$3,'A',$4,'12345678','5102','UN',1,1,1,0,'102','49','49')`,
        [sold, n, h.tenantId, description],
      );
    const page = await summaries.list(
      { types: ['nfse', 'nfe', 'nfce'], limit: 100 },
      h.tenantId,
      'test',
    );
    expect(page.data.find((row) => row.id === service)).toMatchObject({
      customerName: 'Cliente Exemplo',
      description: 'Consultoria',
      itemCount: null,
      errorCode: 'E001',
      errorMessage: 'E001',
    });
    expect(page.data.find((row) => row.id === sold)).toMatchObject({
      customerName: null,
      description: 'Primeiro item',
      itemCount: 2,
      errorCode: null,
    });
  });

  it('filters by the origins every type can answer', async () => {
    const sale = await nfse({ key: 'integ_abc' });
    await nfse({ key: 'integXabc' });
    const scheduled = await document(55, 30);
    await h.admin.query(
      `UPDATE "${h.schema}".nfe_documents SET idempotency_key = 'schedule:s1:2026-12-01' WHERE id = $1`,
      [scheduled],
    );
    const found = async (keyPrefix: string) =>
      (
        await summaries.list(
          { types: ['nfse', 'nfe', 'nfce'], keyPrefix, limit: 100 },
          h.tenantId,
          'test',
        )
      ).data.map((row) => row.id);
    expect(await found('integ_')).toEqual([sale]);
    expect(await found('schedule:')).toEqual([scheduled]);
  });
});
