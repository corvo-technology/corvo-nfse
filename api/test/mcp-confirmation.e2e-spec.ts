/* eslint-disable @typescript-eslint/no-unsafe-member-access */
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import type { DataSource } from 'typeorm';
import {
  closeE2eApp,
  createSeededE2eApp,
  type E2eTestApp,
} from './support/e2e-app';
import { mintToken, type MintedToken } from './support/mcp-e2e';
import { NfseProviderFactory } from '@/infra/external/nfse/nfse-provider.factory';
import { CreditsService } from '@/modules/credits/application/credits.service';
import { InvoiceOrmEntity } from '@/modules/invoice/infra/invoice.orm-entity';

jest.setTimeout(180_000);

/**
 * A live MCP connection issues only what was previewed, once. No worker runs here and the
 * provider is the simulator, so nothing leaves the process.
 */
describe('MCP emission confirmation in the live environment (e2e)', () => {
  let ctx: E2eTestApp;
  let app: INestApplication;
  let db: DataSource;
  let token: MintedToken;
  const companyId = randomUUID();
  const schema = process.env.DB_SCHEMA ?? 'corvo';

  const call = async (args: Record<string, unknown>, name = 'nfse_issue') => {
    const res = await request(app.getHttpServer())
      .post('/v1/mcp')
      .set('Authorization', `Bearer ${token.accessToken}`)
      .send({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name, arguments: args },
      })
      .expect(200);
    const text = res.body.result.content[0].text as string;
    expect(res.body.result.isError ? text : undefined).toBeUndefined();
    return JSON.parse(text) as Record<string, any>;
  };
  const invoices = () =>
    db.getRepository(InvoiceOrmEntity).count({ where: { companyId } });

  beforeAll(async () => {
    ctx = await createSeededE2eApp((builder) =>
      builder.overrideProvider(NfseProviderFactory).useValue({
        isSimulated: () => true,
        forEnvironment: () => ({}),
      }),
    );
    app = ctx.app;
    db = ctx.dataSource;
    token = await mintToken(app, {
      authUserId: ctx.authUserId,
      tenantId: ctx.tenantId,
      scopes: 'nfse:read nfse:write',
      environment: 'live',
    });
    await db.query(
      `INSERT INTO "${schema}".nfse_companies
         (id, tenant_id, legal_name, tax_id, municipality_code,
          municipal_reg, environment, status, created_at, updated_at)
       VALUES ($1, $2, 'Empresa Teste LTDA', '11222333000181', '3550308', '12345',
          'live', 'ready', NOW(), NOW())`,
      [companyId, ctx.tenantId],
    );
    await ctx.moduleFixture
      .get(CreditsService)
      .grantBonus(ctx.tenantId, 5, 'e2e');
  });

  afterAll(async () => {
    await closeE2eApp(ctx);
  });

  it('previews, issues once, and answers a repeated confirmation with the first result', async () => {
    const args = {
      company_id: companyId,
      customer: { name: 'Cliente Exemplo', tax_id: '52998224725' },
      amount: 10,
      service_code: '010101',
      municipality_code: '3550308',
    };

    const shown = await call(args);
    expect(shown).toMatchObject({
      status: 'preview',
      preview: {
        company: { legal_name: 'Empresa Teste LTDA' },
        customer: { name: 'Cliente Exemplo' },
        amount: 10,
        competence_date: expect.any(String),
      },
    });
    expect(await invoices()).toBe(0);

    const changed = await call({
      ...args,
      amount: 1000,
      confirm: true,
      confirmation_token: shown.confirmation_token,
    });
    expect(changed.status).toBe('preview');
    expect(await invoices()).toBe(0);

    const confirmation = {
      ...args,
      confirm: true,
      confirmation_token: shown.confirmation_token,
    };
    const [one, two] = await Promise.all([
      call(confirmation),
      call(confirmation),
    ]);
    expect([one, two].filter((answer) => answer.invoice_id)).not.toHaveLength(
      0,
    );
    expect(await invoices()).toBe(1);

    const again = await call(confirmation);
    expect(again).toMatchObject({
      invoice_id: one.invoice_id ?? two.invoice_id,
      confirmation_replayed: true,
    });
    expect(await invoices()).toBe(1);
  });

  it('previews a batch from the real preparation and confirms it unchanged', async () => {
    const before = await invoices();
    const args = {
      invoices: [
        {
          company_id: companyId,
          amount: 11,
          service_code: '010101',
          municipality_code: '3550308',
        },
      ],
    };

    const shown = await call(args, 'nfse_issue_batch');
    expect(shown).toMatchObject({
      status: 'preview',
      preview: { invoices_to_issue: 1, total_amount: 11 },
    });
    expect(await invoices()).toBe(before);

    const done = await call(
      {
        ...args,
        confirm: true,
        confirmation_token: shown.confirmation_token,
      },
      'nfse_issue_batch',
    );
    expect(done).toMatchObject({ accepted: 1 });
    expect(await invoices()).toBe(before + 1);
  });

  it('creates, changes, pauses and resumes a schedule, confirming all but the pause', async () => {
    const confirmed = async (name: string, args: Record<string, unknown>) => {
      const shown = await call(args, name);
      expect(shown.status).toBe('preview');
      const done = await call(
        {
          ...args,
          confirm: true,
          confirmation_token: shown.confirmation_token,
        },
        name,
      );
      return { shown, done };
    };
    const tomorrow = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Sao_Paulo',
    }).format(new Date(Date.now() + 24 * 60 * 60 * 1000));

    const { done: created } = await confirmed('nfse_issue', {
      company_id: companyId,
      amount: 10,
      service_code: '010101',
      municipality_code: '3550308',
      emission_type: 'RECURRING',
      recurrence_frequency: 'MONTHLY',
      competence_date: tomorrow,
    });
    const schedule_id = created.schedule_id as string;
    expect(schedule_id).toEqual(expect.any(String));

    const { shown, done: updated } = await confirmed('schedule_update', {
      schedule_id,
      amount: 25,
    });
    expect(shown.preview).toMatchObject({
      changes: [{ field: 'amount', before: 10, after: 25 }],
      after: { next_run_on: tomorrow },
    });
    expect(updated.invoice).toMatchObject({ amount: 25 });

    await expect(
      call({ schedule_id }, 'schedule_pause'),
    ).resolves.toMatchObject({ status: 'paused' });

    const resumed = await confirmed('schedule_resume', { schedule_id });
    expect(resumed.shown.preview).toMatchObject({
      amount: 25,
      frequency: 'MONTHLY',
    });
    expect(resumed.done).toMatchObject({ status: 'active' });

    const cancelled = await confirmed('schedule_cancel', { schedule_id });
    expect(cancelled.done).toMatchObject({ status: 'cancelled' });
  });
});
