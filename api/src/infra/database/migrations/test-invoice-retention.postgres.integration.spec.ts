import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import type { IDocumentStorage } from '@/infra/storage/domain/document-storage';
import { TypeOrmTestInvoiceRetention } from '@/modules/invoice/infra/typeorm-test-invoice-retention';
import { createTypeOrmOptions } from '../typeorm.options';

const url = process.env.MIGRATION_TEST_DATABASE_URL;
if (
  url &&
  (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname) ||
    !new URL(url).pathname.endsWith('_test'))
)
  throw new Error('Migration tests require a local _test database');
const describePostgres = url ? describe : describe.skip;
const schema = `test_inv_ret_${randomUUID().replaceAll('-', '')}`;
const now = new Date('2026-12-01T07:00:00Z');
const DAY = 24 * 60 * 60 * 1000;
const ago = (days: number) => new Date(now.getTime() - days * DAY);

/** The purge of old test-environment invoices against a real Postgres. */
describePostgres('test invoice retention', () => {
  let db: DataSource;
  let tenant: string;
  let otherTenant: string;
  let testCompany: string;
  let liveCompany: string;
  let otherCompany: string;
  const deleteFiles = jest.fn(() => Promise.resolve(2));
  let retention: TypeOrmTestInvoiceRetention;

  const q = `"${schema}"`;
  const count = async (table: string, where: string, id: string) =>
    Number(
      (
        await db.query<{ n: string }[]>(
          `SELECT count(*) AS n FROM ${q}.${table} WHERE ${where}`,
          [id],
        )
      )[0].n,
    );

  const addInvoice = async (
    opts: {
      status?: string;
      env?: 'test' | 'live';
      ageDays?: number;
      tenantId?: string;
      companyId?: string;
    } = {},
  ): Promise<string> => {
    const env = opts.env ?? 'test';
    const id = randomUUID();
    await db.query(
      `INSERT INTO ${q}.nfse_invoices (id, tenant_id, company_id, environment, status, idempotency_key, request_hash, customer_snapshot, service_snapshot, tax_snapshot, amount, competence_date, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,repeat('a',64),'{}','{}','{}',100,'2026-01-01',$7)`,
      [
        id,
        opts.tenantId ?? tenant,
        opts.companyId ?? (env === 'test' ? testCompany : liveCompany),
        env,
        opts.status ?? 'authorized',
        randomUUID(),
        ago(opts.ageDays ?? 40),
      ],
    );
    return id;
  };

  const addNfe = async (
    opts: { status?: string; env?: 'test' | 'live'; ageDays?: number } = {},
  ): Promise<string> => {
    const env = opts.env ?? 'test';
    const id = randomUUID();
    await db.query(
      `INSERT INTO ${q}.nfe_documents (id, tenant_id, company_id, environment, model, nat_op, id_dest, recipient, totals, payment, idempotency_key, request_hash, status, updated_at)
       VALUES ($1,$2,$3,$4,65,'Venda',1,NULL,'{}','{}',$5,repeat('a',64),$6,$7)`,
      [
        id,
        tenant,
        env === 'test' ? testCompany : liveCompany,
        env,
        randomUUID(),
        opts.status ?? 'authorized',
        ago(opts.ageDays ?? 40),
      ],
    );
    return id;
  };

  const addOutbox = (aggregate: string, status: string) =>
    db.query(
      `INSERT INTO ${q}.outbox_messages (id, tenant_id, environment, type, aggregate_id, payload, dedupe_key, status)
       VALUES ($1,$2,'test','invoice.emit',$3,'{}',$4,$5)`,
      [randomUUID(), tenant, aggregate, `k:${randomUUID()}`, status],
    );

  const purge = (enabled: boolean, days = 30) =>
    retention.purge(enabled, now, days);
  const invoiceExists = async (id: string) =>
    (await count('nfse_invoices', 'id = $1', id)) === 1;
  const nfeExists = async (id: string) =>
    (await count('nfe_documents', 'id = $1', id)) === 1;

  beforeAll(async () => {
    if (!url) throw new Error('Test database URL is required');
    db = new DataSource(
      createTypeOrmOptions({ url, schema, ssl: false, logging: false }),
    );
    await db.initialize();
    await db.query(`CREATE SCHEMA ${q}`);
    await db.runMigrations();
    tenant = randomUUID();
    otherTenant = randomUUID();
    for (const id of [tenant, otherTenant])
      await db.query(`INSERT INTO ${q}.tenants (id) VALUES ($1)`, [id]);
    const company = async (tenantId: string, env: string) => {
      const id = randomUUID();
      await db.query(
        `INSERT INTO ${q}.nfse_companies (id,tenant_id,legal_name,tax_id,environment) VALUES ($1,$2,'Company','11222333000181',$3)`,
        [id, tenantId, env],
      );
      return id;
    };
    testCompany = await company(tenant, 'test');
    liveCompany = await company(tenant, 'live');
    otherCompany = await company(otherTenant, 'test');
    retention = new TypeOrmTestInvoiceRetention(db, {
      deleteDocumentFiles: deleteFiles,
    } as unknown as IDocumentStorage);
  }, 120000);

  beforeEach(() => deleteFiles.mockClear());

  afterAll(async () => {
    if (db?.isInitialized) {
      await db.query(`DROP SCHEMA IF EXISTS ${q} CASCADE`);
      await db.destroy();
    }
  });

  it('deletes an old final test NFS-e with everything that belongs to it, and keeps the ledger and the numbers', async () => {
    const id = await addInvoice();
    await db.query(
      `INSERT INTO ${q}.nfse_invoice_events (id, invoice_id, to_status, source) VALUES ($1,$2,'authorized','portal')`,
      [randomUUID(), id],
    );
    await addOutbox(id, 'completed');
    await db.query(
      `INSERT INTO ${q}.invoice_download_links (id, tenant_id, invoice_id, invoice_kind, environment, token_hash, token_ciphertext)
       VALUES ($1,$2,$3,'nfse','test',$4,'x')`,
      [randomUUID(), tenant, id, randomUUID()],
    );
    const configId = randomUUID();
    await db.query(
      `INSERT INTO ${q}.webhook_configs (id, tenant_id, url, events, secret, environment) VALUES ($1,$2,'https://example.com',ARRAY['invoice.authorized'],'s','test')`,
      [configId, tenant],
    );
    await db.query(
      `INSERT INTO ${q}.webhook_deliveries (id, tenant_id, webhook_config_id, invoice_id, event_type, url, payload, status, environment)
       VALUES ($1,$2,$3,$4,'invoice.authorized','https://example.com','{}','sent','test')`,
      [randomUUID(), tenant, configId, id],
    );
    const credit = randomUUID();
    await db.query(
      `INSERT INTO ${q}.credit_transactions (id, tenant_id, amount, type, reserved_invoice_id) VALUES ($1,$2,-1,'debit',$3)`,
      [credit, tenant, id],
    );
    const sequences = await db.query<unknown[]>(
      `SELECT * FROM ${q}.nfse_dps_sequences`,
    );

    await purge(true);

    expect(await invoiceExists(id)).toBe(false);
    expect(await count('nfse_invoice_events', 'invoice_id = $1', id)).toBe(0);
    expect(await count('outbox_messages', 'aggregate_id = $1', id)).toBe(0);
    expect(await count('invoice_download_links', 'invoice_id = $1', id)).toBe(
      0,
    );
    expect(await count('webhook_deliveries', 'invoice_id = $1', id)).toBe(0);
    expect(
      await count(
        'credit_transactions',
        'id = $1 AND reserved_invoice_id IS NULL',
        credit,
      ),
    ).toBe(1);
    expect(await db.query(`SELECT * FROM ${q}.nfse_dps_sequences`)).toEqual(
      sequences,
    );
    expect(deleteFiles).toHaveBeenCalledWith(tenant, 'test', 'nfse', id);
  });

  it('deletes the copies a payer holds of the events of a purged invoice', async () => {
    const id = await addInvoice();
    const configId = randomUUID();
    await db.query(
      `INSERT INTO ${q}.webhook_configs (id, tenant_id, url, events, secret, environment) VALUES ($1,$2,'https://example.com',ARRAY['invoice.authorized'],'s','test')`,
      [configId, otherTenant],
    );
    await db.query(
      `INSERT INTO ${q}.webhook_deliveries (id, tenant_id, webhook_config_id, workspace_id, invoice_id, event_type, url, payload, status, environment)
       VALUES ($1,$2,$3,$4,$5,'invoice.authorized','https://example.com','{}','sent','test')`,
      [randomUUID(), otherTenant, configId, tenant, id],
    );

    await purge(true);

    expect(await invoiceExists(id)).toBe(false);
    expect(await count('webhook_deliveries', 'invoice_id = $1', id)).toBe(0);
  });

  it('deletes an old final test NFC-e with its events, history and items', async () => {
    const id = await addNfe();
    await db.query(
      `INSERT INTO ${q}.nfe_document_history (id, tenant_id, document_id, attempt, to_status) VALUES ($1,$2,$3,1,'authorized')`,
      [randomUUID(), tenant, id],
    );
    await db.query(
      `INSERT INTO ${q}.nfe_document_events (id, tenant_id, document_id, tp_evento, n_seq, status) VALUES ($1,$2,$3,'110111',1,'registered')`,
      [randomUUID(), tenant, id],
    );
    await db.query(
      `INSERT INTO ${q}.nfe_document_items (tenant_id, document_id, n_item, code, description, ncm, cfop, unit, quantity, unit_price, total, origin, csosn, pis_cst, cofins_cst)
       VALUES ($1,$2,1,'1','Item','12345678','5102','UN',1,10,10,0,'102','49','49')`,
      [tenant, id],
    );
    await db.query(
      `INSERT INTO ${q}.credit_transactions (id, tenant_id, amount, type, reserved_nfe_document_id) VALUES ($1,$2,-1,'debit',$3)`,
      [randomUUID(), tenant, id],
    );

    await purge(true);

    expect(await nfeExists(id)).toBe(false);
    for (const table of [
      'nfe_document_history',
      'nfe_document_events',
      'nfe_document_items',
    ])
      expect(await count(table, 'document_id = $1', id)).toBe(0);
    expect(
      await count('credit_transactions', 'reserved_nfe_document_id = $1', id),
    ).toBe(0);
    expect(deleteFiles).toHaveBeenCalledWith(tenant, 'test', 'nfe', id);
  });

  it('never touches live rows, young ones, non-final ones or ones with a message in flight', async () => {
    const live = await addInvoice({ env: 'live' });
    const liveNfe = await addNfe({ env: 'live' });
    const young = await addInvoice({ ageDays: 10 });
    const queued = await addInvoice({ status: 'queued' });
    const processing = await addInvoice({ status: 'processing' });
    const manual = await addInvoice({ status: 'manual_review' });
    const cancelling = await addInvoice({ status: 'cancelling' });
    const nfeQueued = await addNfe({ status: 'queued' });
    const nfeContingency = await addNfe({ status: 'contingency_pending' });
    const nfeYoung = await addNfe({ ageDays: 5 });
    const busy = await addInvoice();
    await addOutbox(busy, 'pending');
    const claimed = await addInvoice();
    await addOutbox(claimed, 'claimed');
    const busyNfe = await addNfe();
    await addOutbox(busyNfe, 'pending');

    await purge(true);

    for (const id of [
      live,
      young,
      queued,
      processing,
      manual,
      cancelling,
      busy,
      claimed,
    ])
      expect(await invoiceExists(id)).toBe(true);
    for (const id of [liveNfe, nfeQueued, nfeContingency, nfeYoung, busyNfe])
      expect(await nfeExists(id)).toBe(true);
    expect(await count('outbox_messages', 'aggregate_id = $1', busy)).toBe(1);
  });

  it('removes every final state of an NFS-e and of an NF-e or NFC-e', async () => {
    const ids: string[] = [];
    for (const status of ['authorized', 'cancelled', 'rejected', 'failed'])
      ids.push(await addInvoice({ status }));
    const nfeIds: string[] = [];
    for (const status of [
      'authorized',
      'cancelled',
      'rejected',
      'denied',
      'discarded',
    ])
      nfeIds.push(await addNfe({ status }));
    await purge(true);
    for (const id of ids) expect(await invoiceExists(id)).toBe(false);
    for (const id of nfeIds) expect(await nfeExists(id)).toBe(false);
  });

  it('keeps the references of imports, operations and schedule runs, without the pointer', async () => {
    const id = await addInvoice();
    const importId = randomUUID();
    await db.query(
      `INSERT INTO ${q}.imports (id, tenant_id, user_id, company_id, environment, status, file_name, file_hash, rows_expected)
       VALUES ($1,$2,$3,$4,'test','done','a.csv',repeat('a',64),1)`,
      [importId, tenant, randomUUID(), testCompany],
    );
    await db.query(
      `INSERT INTO ${q}.import_rows (import_id, tenant_id, line, status, data, invoice_id) VALUES ($1,$2,1,'accepted','{}',$3)`,
      [importId, tenant, id],
    );
    await purge(true);
    expect(await invoiceExists(id)).toBe(false);
    expect(
      await count(
        'import_rows',
        'import_id = $1 AND invoice_id IS NULL',
        importId,
      ),
    ).toBe(1);
  });

  it('purges each tenant in its own transaction', async () => {
    const mine = [await addInvoice(), await addInvoice()];
    const other = await addInvoice({
      tenantId: otherTenant,
      companyId: otherCompany,
    });
    await purge(true);
    for (const id of mine) expect(await invoiceExists(id)).toBe(false);
    expect(await invoiceExists(other)).toBe(false);
  });

  it('dry run deletes nothing and touches no file', async () => {
    const id = await addInvoice();
    const nfe = await addNfe();
    await addOutbox(id, 'completed');
    await purge(false);
    expect(await invoiceExists(id)).toBe(true);
    expect(await nfeExists(nfe)).toBe(true);
    expect(await count('outbox_messages', 'aggregate_id = $1', id)).toBe(1);
    expect(deleteFiles).not.toHaveBeenCalled();
    await purge(true);
    expect(await invoiceExists(id)).toBe(false);
  });

  it('a storage failure does not undo the delete or stop the others', async () => {
    const a = await addInvoice();
    const b = await addInvoice();
    deleteFiles.mockRejectedValueOnce(new Error('s3 down'));
    await purge(true);
    expect(await invoiceExists(a)).toBe(false);
    expect(await invoiceExists(b)).toBe(false);
    expect(deleteFiles).toHaveBeenCalledTimes(2);
  });

  it('keeps what is younger than the configured days', async () => {
    const id = await addInvoice({ ageDays: 40 });
    await purge(true, 60);
    expect(await invoiceExists(id)).toBe(true);
    await purge(true, 30);
    expect(await invoiceExists(id)).toBe(false);
  });
});
