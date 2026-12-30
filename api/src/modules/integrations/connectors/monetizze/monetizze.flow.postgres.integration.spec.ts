/* eslint-disable @typescript-eslint/no-unsafe-member-access */
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ConfigService } from '@nestjs/config';
import { UnauthorizedException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { createTypeOrmOptions } from '@/infra/database/typeorm.options';
import { SecretsCipherService } from '@/infra/shared/secrets-cipher.service';
import type { CompanyService } from '@/modules/company/application/company.service';
import { ConnectionService } from '../../application/connection.service';
import { CredentialsService } from '../../application/credentials.service';
import { EventHandlerService } from '../../application/event-handler.service';
import { EventProcessorService } from '../../application/event-processor.service';
import { InboundReceiverService } from '../../application/inbound-receiver.service';
import { OperationEmitter } from '../../application/operation-emitter.service';
import { ConnectorRegistry } from '../../domain/connector-registry';
import {
  InvoiceIssuancePort,
  type IssueInvoiceCommand,
} from '../../domain/invoice-issuance.port';
import { IntegrationConnectionOrmEntity } from '../../infra/integration-connection.orm-entity';
import { IntegrationCustomerLinkOrmEntity } from '../../infra/integration-customer-link.orm-entity';
import { IntegrationEventOrmEntity } from '../../infra/integration-event.orm-entity';
import { IntegrationOperationOrmEntity } from '../../infra/integration-operation.orm-entity';
import { IntegrationRuleOrmEntity } from '../../infra/integration-rule.orm-entity';
import { TypeOrmCustomerMemoryRepository } from '../../infra/typeorm-customer-memory.repository';
import { TypeOrmIntegrationConnectionRepository } from '../../infra/typeorm-integration-connection.repository';
import { TypeOrmIntegrationEventRepository } from '../../infra/typeorm-integration-event.repository';
import { TypeOrmIntegrationOperationRepository } from '../../infra/typeorm-integration-operation.repository';
import { TypeOrmIntegrationRuleRepository } from '../../infra/typeorm-integration-rule.repository';
import { MonetizzeConnector } from './monetizze.connector';
import { FakeCancellation } from '../../testing/fake-cancellation';

const url = process.env.MIGRATION_TEST_DATABASE_URL;
if (
  url &&
  (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname) ||
    !new URL(url).pathname.endsWith('_test'))
)
  throw new Error('Integrations tests require a local _test database');
const describePostgres = url ? describe : describe.skip;
jest.setTimeout(60_000);

const schema = `integ_monetizze_${randomUUID().replaceAll('-', '')}`;
const tenant = randomUUID();
const company = randomUUID();
const KEY = 'chave-unica-fake-0123456789abcdef';

type Json = Record<string, any>;

const fixture = (name: string, ext = 'json') =>
  readFileSync(join(__dirname, '__fixtures__', `${name}.${ext}`), 'utf8');
const changed = (name: string, change: (event: Json) => void) => {
  const event = JSON.parse(fixture(name)) as Json;
  change(event);
  return JSON.stringify(event);
};

const cancellation = new FakeCancellation();

class FakeIssuance extends InvoiceIssuancePort {
  invoices = new Map<string, string>();
  commands: IssueInvoiceCommand[] = [];
  issue(command: IssueInvoiceCommand) {
    this.commands.push(command);
    const known = this.invoices.get(command.idempotencyKey);
    if (known) return Promise.resolve({ invoiceId: known, replay: true });
    const id = randomUUID();
    this.invoices.set(command.idempotencyKey, id);
    return Promise.resolve({ invoiceId: id, replay: false });
  }
}

describePostgres('Monetizze connector through the real pipeline', () => {
  let db: DataSource;
  let issuance: FakeIssuance;
  let connections: ConnectionService;
  let receiver: InboundReceiverService;
  let processor: EventProcessorService;
  const t = (name: string) => `"${schema}"."${name}"`;

  /** The URL secret the client would copy from the create response. */
  async function activeConnection(
    options: {
      environment?: 'test' | 'live';
      allowAnonymousCustomer?: boolean;
      cancelOnRefund?: boolean;
      invoiceValue?: string;
    } = {},
  ) {
    const created = await connections.create(tenant, {
      provider: 'monetizze',
      companyId: company,
      environment: options.environment ?? 'live',
      credentials: {
        chaveUnica: KEY,
        ...(options.invoiceValue ? { invoiceValue: options.invoiceValue } : {}),
      },
    });
    const { webhookSecret } = connections.toView(created).credentials;
    await connections.validate(tenant, created.id);
    const allowAnonymousCustomer = options.allowAnonymousCustomer ?? true;
    const cancelOnRefund = options.cancelOnRefund ?? false;
    await connections.replaceRules(tenant, created.id, [
      {
        externalProductId: null,
        service: { code: '010101' },
        sendEmail: false,
        allowAnonymousCustomer,
        cancelOnRefund,
        issueAfterDays: 0,
      },
      {
        externalProductId: '4000001',
        service: { code: '020202', description: 'Curso' },
        sendEmail: true,
        allowAnonymousCustomer,
        cancelOnRefund,
        issueAfterDays: 0,
      },
    ]);
    const active = await connections.activate(tenant, created.id);
    return { publicId: active.publicId, webhookSecret };
  }
  const delivery = (body: string, webhookSecret: string) => ({
    rawBody: Buffer.from(body),
    headers: {},
    query: { webhookSecret },
  });
  const drain = async () => {
    for (let i = 0; i < 5; i++) if ((await processor.runOnce()) === 0) return;
  };
  const count = async (table: string) => {
    const rows: Array<{ n: number }> = await db.query(
      `SELECT count(*)::int AS n FROM ${t(table)}`,
    );
    return rows[0].n;
  };
  const blockReason = async () => {
    const rows: Array<{ block_reason: string }> = await db.query(
      `SELECT block_reason FROM ${t('integration_operations')}`,
    );
    return rows[0]?.block_reason;
  };

  beforeAll(async () => {
    db = new DataSource(
      createTypeOrmOptions({ url: url!, schema, ssl: false, logging: false }),
    );
    await db.initialize();
    await db.query(`CREATE SCHEMA "${schema}"`);
    await db.runMigrations();
    await db.query(`INSERT INTO ${t('tenants')} (id) VALUES ($1)`, [tenant]);
    await db.query(
      `INSERT INTO ${t('nfse_companies')} (id,tenant_id,legal_name,tax_id,environment) VALUES ($1,$2,'F','11222333000181','test')`,
      [company, tenant],
    );
    const registry = new ConnectorRegistry();
    registry.register(new MonetizzeConnector());
    const cipher = new SecretsCipherService(
      new ConfigService({
        meta: { secretsEncryptionKey: randomBytes(32).toString('base64') },
      }),
    );
    const connectionRepo = new TypeOrmIntegrationConnectionRepository(
      db.getRepository(IntegrationConnectionOrmEntity),
    );
    const events = new TypeOrmIntegrationEventRepository(
      db.getRepository(IntegrationEventOrmEntity),
    );
    const operations = new TypeOrmIntegrationOperationRepository(
      db.getRepository(IntegrationOperationOrmEntity),
    );
    const rules = new TypeOrmIntegrationRuleRepository(
      db.getRepository(IntegrationRuleOrmEntity),
    );
    issuance = new FakeIssuance();
    connections = new ConnectionService(
      registry,
      connectionRepo,
      rules,
      new CredentialsService(cipher),
      {
        findById: () => Promise.resolve({}),
        ensureReady: () => Promise.resolve({}),
      } as unknown as CompanyService,
    );
    receiver = new InboundReceiverService(
      registry,
      connections,
      events,
      cipher,
    );
    const emitter = new OperationEmitter(
      connections,
      operations,
      rules,
      issuance,
      events,
      cancellation,
      undefined,
      undefined,
      new TypeOrmCustomerMemoryRepository(
        db.getRepository(IntegrationCustomerLinkOrmEntity),
      ),
      registry,
    );
    processor = new EventProcessorService(
      events,
      new EventHandlerService(
        registry,
        connections,
        operations,
        emitter,
        cipher,
      ),
    );
  });
  afterAll(async () => {
    await db.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await db.destroy();
  });
  beforeEach(async () => {
    await db.query(`DELETE FROM ${t('integration_events')}`);
    await db.query(`DELETE FROM ${t('integration_operations')}`);
    await db.query(`DELETE FROM ${t('integration_customer_links')}`);
    issuance.invoices.clear();
    issuance.commands = [];
    cancellation.calls = [];
  });

  it('creating a connection needs only the chave única: the URL secret is generated and the option defaults to the total', async () => {
    const { webhookSecret } = await activeConnection();
    expect(webhookSecret).toMatch(/^[A-Za-z0-9_-]{32}$/);
    const rows: Array<{ external_account_id: string }> = await db.query(
      `SELECT external_account_id FROM ${t('integration_connections')}`,
    );
    expect(rows[0].external_account_id).toMatch(/^monetizze:[0-9a-f]{24}$/);
  });

  it('refuses a value option that is not offered', async () => {
    await expect(
      connections.create(tenant, {
        provider: 'monetizze',
        companyId: company,
        environment: 'live',
        credentials: { chaveUnica: KEY, invoiceValue: 'half' },
      }),
    ).rejects.toThrow('Invalid value');
  });

  it('an approved sale (form-encoded, as the official example reads it) issues one invoice with the product rule and the buyer document', async () => {
    const { publicId, webhookSecret } = await activeConnection({
      allowAnonymousCustomer: false,
    });
    await expect(
      receiver.receive(
        publicId,
        delivery(fixture('sale-approved', 'form'), webhookSecret),
      ),
    ).resolves.toEqual({ status: 'accepted' });
    await drain();
    expect(issuance.commands).toHaveLength(1);
    expect(issuance.commands[0].request).toMatchObject({
      amount: 97.9,
      email: true,
      service: { code: '020202', description: 'Curso' },
      customer: { taxId: '52998224725', name: 'Maria Compradora' },
      externalId: 'monetizze:9000001',
    });
  });

  it('the same sale in JSON issues too, and "minha parte" issues the producer share', async () => {
    const { publicId, webhookSecret } = await activeConnection({
      invoiceValue: 'mine',
    });
    await receiver.receive(
      publicId,
      delivery(fixture('sale-approved'), webhookSecret),
    );
    await drain();
    expect(issuance.commands[0].request).toMatchObject({ amount: 72.4 });
  });

  const withStatus = (status: number, change?: (event: Json) => void) =>
    changed('sale-approved', (e) => {
      e.venda.codigo_status = status;
      e.tipoEvento = { codigo: status };
      change?.(e);
    });
  const send = async (
    target: { publicId: string; webhookSecret: string },
    body: string,
  ) => {
    const result = await receiver.receive(
      target.publicId,
      delivery(body, target.webhookSecret),
    );
    await drain();
    return result;
  };
  const sales = (): Promise<
    Array<{
      operation_key: string;
      commercial_state: string;
      block_reason: string | null;
    }>
  > =>
    db.query(
      `SELECT operation_key, commercial_state, block_reason FROM ${t('integration_operations')} ORDER BY created_at`,
    );
  const issued = {
    operation_key: 'monetizze:9000001',
    commercial_state: 'paid',
    block_reason: null,
  };

  it('Finalizada and, 30 days later, Completa of the same sale issue one invoice', async () => {
    const target = await activeConnection();
    await send(target, fixture('sale-approved'));
    // Completa keeps the date the payment was confirmed (dataFinalizada).
    await send(target, withStatus(6));
    expect(await count('integration_events')).toBe(2);
    expect(issuance.commands).toHaveLength(1);
    expect(issuance.commands[0].request).toMatchObject({
      competenceDate: '2026-11-26',
    });
    expect(await sales()).toEqual([issued]);
  });

  it('Completa for a sale that waits for data neither duplicates it nor issues', async () => {
    const target = await activeConnection({ allowAnonymousCustomer: false });
    const noDocument = (e: Json) => delete e.comprador.cnpj_cpf;
    await send(target, withStatus(2, noDocument));
    await send(target, withStatus(6, noDocument));
    expect(issuance.commands).toHaveLength(0);
    expect(await sales()).toEqual([
      { ...issued, block_reason: 'customer_tax_id_missing' },
    ]);
  });

  it('Bloqueada after the invoice changes nothing, and the way back to Completa issues nothing new', async () => {
    const target = await activeConnection({ cancelOnRefund: true });
    await send(target, fixture('sale-approved'));
    await expect(send(target, withStatus(5))).resolves.toEqual({
      status: 'ignored',
    });
    await send(target, withStatus(2));
    await send(target, withStatus(6));
    expect(issuance.commands).toHaveLength(1);
    expect(cancellation.calls).toHaveLength(0);
    expect(await sales()).toEqual([issued]);
  });

  it('Bloqueada before the invoice does not hold the sale: Finalizada still issues it', async () => {
    const target = await activeConnection();
    await send(target, withStatus(5));
    expect(await count('integration_operations')).toBe(0);
    await send(target, fixture('sale-approved'));
    expect(issuance.commands).toHaveLength(1);
    expect(await sales()).toEqual([issued]);
  });

  it('an ambiguous amount goes to attention and no invoice is asked for', async () => {
    const target = await activeConnection();
    await send(
      target,
      withStatus(2, (e) => (e.venda.valor = '1.457')),
    );
    expect(issuance.commands).toHaveLength(0);
    const rows: Array<{ state: string }> = await db.query(
      `SELECT state FROM ${t('integration_events')}`,
    );
    expect(rows).toEqual([{ state: 'needs_attention' }]);
  });

  /** A charge of a subscription; without a document unless one is given. */
  const charge = (
    code: string,
    subscription: number,
    buyer: { cnpj_cpf?: string; email?: string } = {},
  ) =>
    withStatus(2, (e) => {
      e.venda.codigo = code;
      e.assinatura = { codigo: subscription, parcela: 2 };
      delete e.comprador.cnpj_cpf;
      Object.assign(e.comprador, buyer);
    });

  it('the next charge of a subscription reuses the confirmed CPF, another subscription does not', async () => {
    const target = await activeConnection({ allowAnonymousCustomer: false });
    await send(target, charge('1', 3184, { cnpj_cpf: '52998224725' }));
    await send(target, charge('2', 3184));
    await send(target, charge('3', 9999));
    expect(issuance.commands.map((c) => c.request.customer?.taxId)).toEqual([
      '52998224725',
      '52998224725',
    ]);
    expect((await sales()).map((s) => s.block_reason)).toEqual([
      null,
      null,
      'customer_tax_id_missing',
    ]);
  });

  it('a charge that waited is issued once the subscription gets a CPF', async () => {
    const target = await activeConnection({ allowAnonymousCustomer: false });
    await send(target, charge('1', 3184));
    expect(issuance.commands).toHaveLength(0);
    await send(target, charge('2', 3184, { cnpj_cpf: '52998224725' }));
    expect(issuance.commands.map((c) => c.request.externalId).sort()).toEqual([
      'monetizze:1',
      'monetizze:2',
    ]);
  });

  it('a subscription charge with another e-mail is not given the remembered CPF', async () => {
    const target = await activeConnection({ allowAnonymousCustomer: false });
    await send(target, charge('1', 3184, { cnpj_cpf: '52998224725' }));
    await send(target, charge('2', 3184, { email: 'outra@example.com' }));
    expect(issuance.commands).toHaveLength(1);
    expect((await sales())[1].block_reason).toBe('customer_memory_mismatch');
  });

  it('Monetizze retrying the same delivery does not issue twice', async () => {
    const { publicId, webhookSecret } = await activeConnection();
    const body = fixture('sale-approved');
    await Promise.all([
      receiver.receive(publicId, delivery(body, webhookSecret)),
      receiver.receive(publicId, delivery(body, webhookSecret)),
    ]);
    await receiver.receive(publicId, delivery(body, webhookSecret));
    await drain();
    expect(await count('integration_events')).toBe(1);
    expect(issuance.invoices.size).toBe(1);
  });

  it('a notice sent to an affiliate is acknowledged and not stored', async () => {
    const { publicId, webhookSecret } = await activeConnection();
    await expect(
      receiver.receive(
        publicId,
        delivery(
          changed('sale-approved', (e) => {
            e.tipoPostback = { codigo: 4, descricao: 'Afiliado' };
          }),
          webhookSecret,
        ),
      ),
    ).resolves.toEqual({ status: 'ignored' });
    expect(await count('integration_events')).toBe(0);
  });

  it('a foreign buyer waits for the data to be completed', async () => {
    const { publicId, webhookSecret } = await activeConnection({
      allowAnonymousCustomer: false,
    });
    await receiver.receive(
      publicId,
      delivery(
        changed('sale-approved', (e) => {
          e.comprador.pais = 'Portugal';
        }),
        webhookSecret,
      ),
    );
    await drain();
    expect(issuance.commands).toHaveLength(0);
    expect(await blockReason()).toBe('customer_tax_id_missing');
  });

  it('with "cancel on refund" on, a refund after the invoice asks for that invoice to be cancelled, once', async () => {
    const { publicId, webhookSecret } = await activeConnection({
      cancelOnRefund: true,
    });
    await receiver.receive(
      publicId,
      delivery(fixture('sale-approved'), webhookSecret),
    );
    await drain();
    await receiver.receive(
      publicId,
      delivery(fixture('sale-refunded'), webhookSecret),
    );
    // Monetizze delivering the refund twice is the same outcome and must not cancel twice.
    await receiver.receive(
      publicId,
      delivery(fixture('sale-refunded'), webhookSecret),
    );
    await drain();
    const [invoiceId] = [...issuance.invoices.values()];
    expect(cancellation.calls).toEqual([
      {
        tenantId: tenant,
        environment: 'live',
        invoiceId,
        description: 'Cancelado por reembolso',
      },
    ]);
    expect(await blockReason()).toBe('cancel_requested');
  });

  it('without the option, a refund after the invoice leaves the invoice alone and flags it', async () => {
    const { publicId, webhookSecret } = await activeConnection();
    await receiver.receive(
      publicId,
      delivery(fixture('sale-approved'), webhookSecret),
    );
    await drain();
    await receiver.receive(
      publicId,
      delivery(fixture('sale-refunded'), webhookSecret),
    );
    await drain();
    expect(issuance.invoices.size).toBe(1);
    expect(cancellation.calls).toHaveLength(0);
    const rows: Array<{ block_reason: string; commercial_state: string }> =
      await db.query(
        `SELECT block_reason, commercial_state FROM ${t('integration_operations')}`,
      );
    expect(rows).toEqual([
      { block_reason: 'refund_after_invoice', commercial_state: 'refunded' },
    ]);
  });

  it('a refund for a sale we never saw is dropped without blocking Monetizze', async () => {
    const { publicId, webhookSecret } = await activeConnection();
    await expect(
      receiver.receive(
        publicId,
        delivery(fixture('sale-refunded'), webhookSecret),
      ),
    ).resolves.toEqual({ status: 'accepted' });
    await drain();
    expect(issuance.commands).toHaveLength(0);
    expect(await count('integration_operations')).toBe(0);
  });

  it('a wrong URL secret or a wrong chave única is rejected and nothing is stored', async () => {
    const { publicId, webhookSecret } = await activeConnection();
    await expect(
      receiver.receive(publicId, delivery(fixture('sale-approved'), 'wrong')),
    ).rejects.toThrow(UnauthorizedException);
    await expect(
      receiver.receive(
        publicId,
        delivery(
          changed('sale-approved', (e) => (e.chave_unica = 'nope')),
          webhookSecret,
        ),
      ),
    ).rejects.toThrow(UnauthorizedException);
    expect(await count('integration_events')).toBe(0);
  });

  it('statuses the connector does not handle are acknowledged and not stored', async () => {
    const { publicId, webhookSecret } = await activeConnection();
    for (const status of [1, 3, 5])
      await expect(
        receiver.receive(
          publicId,
          delivery(
            changed('sale-approved', (e) => {
              e.venda.codigo_status = status;
              delete e.tipoEvento;
            }),
            webhookSecret,
          ),
        ),
      ).resolves.toEqual({ status: 'ignored' });
    expect(await count('integration_events')).toBe(0);
  });
});
