/* eslint-disable @typescript-eslint/no-unsafe-member-access -- supertest bodies and raw SQL rows are untyped */
import { randomBytes, randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import request from 'supertest';
import type { DataSource } from 'typeorm';
import { writeIbptFixture } from '../src/modules/nfe/testing/ibpt-fixture';
import {
  apiKeyHeader,
  closeE2eApp,
  createSeededE2eApp,
  type E2eTestApp,
} from './support/e2e-app';

/** `POST /v1/invoices/calculate` with `type` nfe / nfce against the real app and database. */
const COMPANY_TAX_ID = '11222333000181';

const item = (overrides: Record<string, unknown> = {}) => ({
  ncm: '61091000',
  cfop: '5102',
  quantity: 2,
  unitPrice: 10,
  ...overrides,
});

describe('POST /v1/invoices/calculate for goods (e2e)', () => {
  let ctx: E2eTestApp;
  let db: DataSource;
  let key: string;
  const schema = process.env.DB_SCHEMA ?? 'corvo';
  const companyId = randomUUID();

  const calculate = (payload: unknown) =>
    request(ctx.app.getHttpServer())
      .post('/v1/invoices/calculate')
      .set(apiKeyHeader(key))
      .send(payload as object);

  beforeAll(async () => {
    // Fixture rates (not real IBPT data): SP, NCM 61091000 = 10% federal + 18% state.
    process.env.IBPT_DATA_DIR = writeIbptFixture();
    ctx = await createSeededE2eApp();
    db = ctx.dataSource;
    const hex = randomBytes(20).toString('hex');
    key = `corvo_test_${hex}`;
    await db.query(
      `INSERT INTO "${schema}".api_keys (id, tenant_id, name, environment, key_prefix, key_hash, scope, created_at)
       VALUES ($1, $2, 'e2e-calc', 'test', $3, $4, 'full_access', NOW())`,
      [
        randomUUID(),
        ctx.tenantId,
        `corvo_test_${hex.substring(0, 12)}`,
        await argon2.hash(key),
      ],
    );
    await db.query(
      `INSERT INTO "${schema}".nfse_companies
         (id, tenant_id, legal_name, tax_id, municipality_code, environment, status,
          address_street, address_number, address_district, address_zip, address_city, address_state,
          created_at, updated_at)
       VALUES ($1, $2, 'Empresa Teste LTDA', $3, '3550308', 'test', 'ready',
          'Avenida Paulista', '1000', 'Bela Vista', '01310100', 'São Paulo', 'SP', NOW(), NOW())`,
      [companyId, ctx.tenantId, COMPANY_TAX_ID],
    );
  });

  afterAll(async () => {
    delete process.env.IBPT_DATA_DIR;
    await closeE2eApp(ctx);
  });

  it.each(['nfe', 'nfce'])(
    'type %s: answers the contract and saves nothing',
    async (type) => {
      const res = await calculate({ type, companyId, items: [item()] });
      expect(res.status).toBe(200);
      expect(res.body.data).toEqual({
        items: [
          {
            nItem: 1,
            vProd: '20.00',
            vTotTrib: '5.60',
            icmsSn: { csosn: '102' },
            approximateTaxes: {
              federal: '2.00',
              state: '3.60',
              municipal: '0.00',
              total: '5.60',
              percent: '28.00',
              source: 'IBPT',
              version: 'TEST.1',
            },
            ibsCbs: null,
            warnings: [],
          },
        ],
        totals: {
          vProd: '20.00',
          vTotTrib: '5.60',
          vTotTribPercent: '28.00',
          vCredICMSSN: '0.00',
          ibsCbs: null,
        },
        warnings: [],
      });
      const rows: Array<{ n: string }> = await db.query(
        `SELECT count(*)::text AS n FROM "${schema}".nfe_documents WHERE tenant_id = $1`,
        [ctx.tenantId],
      );
      expect(rows[0].n).toBe('0');
    },
  );

  it('works before the NF-e settings exist and accepts the recipient and the extra item fields of the emission body', async () => {
    const res = await calculate({
      type: 'nfe',
      companyId,
      recipient: { state: 'RJ' },
      items: [item({ description: 'x', code: 'A', unit: 'UN' })],
    });
    expect(res.status).toBe(200);
  });

  it('accepts the whole recipient of the emission body and ignores it', async () => {
    const res = await calculate({
      type: 'nfe',
      companyId,
      recipient: {
        taxId: '123.456.789-09',
        name: 'Maria da Silva',
        email: 'maria@example.com',
        indIeDest: 9,
        stateRegistration: null,
        address: {
          street: 'Rua das Flores',
          number: '10',
          complement: null,
          district: 'Centro',
          zip: '01001000',
          cityCode: '3550308',
          city: 'São Paulo',
          state: 'SP',
        },
      },
      items: [item()],
    });
    expect(res.status).toBe(200);
  });

  it('an NCM that is not in the table gives a warning and no vTotTrib', async () => {
    const res = await calculate({
      type: 'nfe',
      companyId,
      items: [item({ ncm: '99999999' })],
    });
    expect(res.status).toBe(200);
    expect(res.body.data.items[0]).toMatchObject({
      vTotTrib: null,
      approximateTaxes: null,
      warnings: [{ code: 'IBPT_NCM_NOT_FOUND' }],
    });
    expect(res.body.data.totals.vTotTrib).toBeNull();
  });

  it('CSOSN 101 needs pCredSN: 422 first, then the credit once the company has it', async () => {
    const refused = await calculate({
      type: 'nfe',
      companyId,
      items: [item({ tax: { csosn: '101' } })],
    });
    expect(refused.status).toBe(422);
    expect(refused.body.details[0]).toMatchObject({
      field: 'items[0].tax.pCredSN',
      code: 'ERROR_PCRED_SN_REQUIRED',
    });

    await request(ctx.app.getHttpServer())
      .put(`/v1/companies/${companyId}/nfe-settings`)
      .set(apiKeyHeader(key))
      .send({ stateRegistration: '110042490114', crt: 1, pCredSN: 1.25 })
      .expect(200);
    const ok = await calculate({
      type: 'nfce',
      companyId,
      items: [item({ tax: { csosn: '101' } })],
    });
    expect(ok.status).toBe(200);
    expect(ok.body.data.items[0].icmsSn).toEqual({
      csosn: '101',
      pCredSN: '1.2500',
      vCredICMSSN: '0.25',
    });
    expect(ok.body.data.totals.vCredICMSSN).toBe('0.25');
  });

  it('refuses an invalid body (no items, no NCM)', async () => {
    expect(
      (await calculate({ type: 'nfe', companyId, items: [] })).status,
    ).toBe(400);
    expect(
      (
        await calculate({
          type: 'nfe',
          companyId,
          items: [{ cfop: '5102', quantity: 1, unitPrice: 1 }],
        })
      ).status,
    ).toBe(400);
  });

  it('an unknown company is a 404', async () => {
    const res = await calculate({
      type: 'nfe',
      companyId: randomUUID(),
      items: [item()],
    });
    expect(res.status).toBe(404);
  });

  it('without a key it is 401', async () => {
    await request(ctx.app.getHttpServer())
      .post('/v1/invoices/calculate')
      .send({ type: 'nfe', companyId, items: [item()] })
      .expect(401);
  });
});
