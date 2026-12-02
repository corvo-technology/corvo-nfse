/* eslint-disable @typescript-eslint/no-unsafe-member-access -- supertest bodies and raw SQL rows are untyped */
import { randomBytes, randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import request from 'supertest';
import type { DataSource } from 'typeorm';
import {
  apiKeyHeader,
  closeE2eApp,
  createSeededE2eApp,
  type E2eTestApp,
} from './support/e2e-app';

/**
 * A service profile with only some of CST, cClassTrib and cIndOp used to save fine and then block
 * every note with a generic message. Now it is refused on save, and a legacy row that is already
 * incomplete is explained in Portuguese when a note is calculated with it.
 */
const COMPANY_TAX_ID = '11222333000181';
const MISSING_INDOP =
  'Perfil de serviço incompleto: falta o indicador de operação (cIndOp). Preencha CST, cClassTrib e cIndOp juntos ou deixe os três vazios.';

function expectOk(res: { status: number; body: unknown }): void {
  if (res.status !== 200) throw new Error(JSON.stringify(res.body));
}

describe('Service profile classification (e2e)', () => {
  let ctx: E2eTestApp;
  let db: DataSource;
  let key: string;
  const schema = process.env.DB_SCHEMA ?? 'corvo';
  const companyId = randomUUID();

  const api = (method: 'post' | 'put', path: string, body: object) =>
    request(ctx.app.getHttpServer())
      [method](`/v1${path}`)
      .set(apiKeyHeader(key))
      .send(body);

  const profileBody = (overrides: Record<string, unknown> = {}) => ({
    name: 'Consultoria',
    serviceCode: '010101',
    cst: '000',
    classCode: '000001',
    operationIndicator: '100301',
    issTaxation: 'NORMAL',
    issRate: '3.00',
    incidenceMunicipalityCode: '3550308',
    withholdingPolicy: 'NONE_CONFIRMED',
    effectiveFrom: '2026-01-01',
    ...overrides,
  });

  const calculate = (serviceProfileId: string) =>
    api('post', '/invoices/calculate', {
      companyId,
      customer: {
        taxId: '11444777000161',
        name: 'Tomador PJ de teste',
        address: {
          city: 'São Paulo',
          state: 'SP',
          municipalityCode: '3550308',
        },
      },
      service: {
        code: '010101',
        description: 'Consultoria',
        municipalityCode: '3550308',
        serviceProfileId,
      },
      amount: 1000,
      competenceDate: '2026-10-13',
    });

  beforeAll(async () => {
    ctx = await createSeededE2eApp();
    db = ctx.dataSource;
    const hex = randomBytes(20).toString('hex');
    key = `corvo_test_${hex}`;
    await db.query(
      `INSERT INTO "${schema}".api_keys (id, tenant_id, name, environment, key_prefix, key_hash, scope, created_at)
       VALUES ($1, $2, 'e2e-service-profile', 'test', $3, $4, 'full_access', NOW())`,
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
       VALUES ($1, $2, 'Empresa Simples LTDA', $3, '3550308', 'test', 'ready',
          'Avenida Paulista', '1000', 'Bela Vista', '01310100', 'São Paulo', 'SP', NOW(), NOW())`,
      [companyId, ctx.tenantId, COMPANY_TAX_ID],
    );
    const fiscal = await api('put', `/companies/${companyId}/fiscal-profile`, {
      taxRegime: 'SIMPLES_NACIONAL',
      simpleNational: true,
      simplesIssRate: '3.00',
      validFrom: '2026-01-01',
    });
    expect(fiscal.status).toBe(200);
    const approved = await api(
      'post',
      `/companies/${companyId}/fiscal-profile/${fiscal.body.data.id}/approve`,
      {},
    );
    expect(approved.status).toBeLessThan(300);
  });

  afterAll(async () => {
    await closeE2eApp(ctx);
  });

  it('refuses CST and cClassTrib without cIndOp with a 422 naming the field', async () => {
    const res = await api(
      'post',
      `/companies/${companyId}/service-tax-profiles`,
      profileBody({ operationIndicator: null }),
    );
    expect(res.status).toBe(422);
    expect(res.body.details).toEqual([
      expect.objectContaining({
        field: 'operationIndicator',
        code: 'ERROR_INCOMPLETE_CLASSIFICATION',
        message: MISSING_INDOP,
      }),
    ]);
  });

  it('calculates a note with a complete profile without blocking', async () => {
    const created = await api(
      'post',
      `/companies/${companyId}/service-tax-profiles`,
      profileBody(),
    );
    expect(created.status).toBe(201);
    const id = created.body.data.id as string;
    await api(
      'post',
      `/companies/${companyId}/service-tax-profiles/${id}/approve`,
      {},
    );
    const res = await calculate(id);
    expectOk(res);
    expect(res.body.data.status).toBe('ready');
  });

  it('explains in Portuguese a legacy incomplete profile when calculating', async () => {
    const id = randomUUID();
    await db.query(
      `INSERT INTO "${schema}".company_service_tax_profiles
         (id, tenant_id, company_id, name, service_code, cst, class_code, operation_indicator,
          incidence_municipality_code, iss_taxation, iss_rate, withholding_policy,
          effective_from, classification_source, review_status, created_at)
       VALUES ($1, $2, $3, 'Legado', '010101', '000', '000001', NULL,
          '3550308', 'NORMAL', 3, 'NONE_CONFIRMED',
          '2026-01-01', 'manual', 'approved', NOW())`,
      [id, ctx.tenantId, companyId],
    );
    const res = await calculate(id);
    expectOk(res);
    expect(res.body.data.status).toBe('blocked');
    expect(res.body.data.blocking.code).toBe('FISCAL_VALIDATION_FAILED');
    expect(res.body.data.blocking.message).toBe(MISSING_INDOP);
  });
});
