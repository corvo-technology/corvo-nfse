/* eslint-disable @typescript-eslint/no-unsafe-member-access -- fixtures and raw SQL are untyped */
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ConfigService } from '@nestjs/config';
import { FakeAccountAudit } from '@/modules/account-audit/testing/fake-account-audit';
import { BillingUsageService } from '@/modules/billing/application/billing-usage.service';
import { TypeOrmBillingRepository } from '@/modules/billing/infra/typeorm-billing.repository';
import type { CompanyService } from '@/modules/company/application/company.service';
import { TypeOrmCreditTransactionRepository } from '@/modules/credits/infra/typeorm-credit-transaction.repository';
import { ConnectionService } from '@/modules/integrations/application/connection.service';
import { CredentialsService } from '@/modules/integrations/application/credentials.service';
import { EventHandlerService } from '@/modules/integrations/application/event-handler.service';
import { EventProcessorService } from '@/modules/integrations/application/event-processor.service';
import { InboundReceiverService } from '@/modules/integrations/application/inbound-receiver.service';
import { OperationEmitter } from '@/modules/integrations/application/operation-emitter.service';
import { HotmartConnector } from '@/modules/integrations/connectors/hotmart/hotmart.connector';
import { ConnectorRegistry } from '@/modules/integrations/domain/connector-registry';
import { IntegrationConnectionOrmEntity } from '@/modules/integrations/infra/integration-connection.orm-entity';
import { IntegrationEventOrmEntity } from '@/modules/integrations/infra/integration-event.orm-entity';
import { IntegrationOperationOrmEntity } from '@/modules/integrations/infra/integration-operation.orm-entity';
import { IntegrationRuleOrmEntity } from '@/modules/integrations/infra/integration-rule.orm-entity';
import { TypeOrmIntegrationConnectionRepository } from '@/modules/integrations/infra/typeorm-integration-connection.repository';
import { TypeOrmIntegrationEventRepository } from '@/modules/integrations/infra/typeorm-integration-event.repository';
import { TypeOrmIntegrationOperationRepository } from '@/modules/integrations/infra/typeorm-integration-operation.repository';
import { TypeOrmIntegrationRuleRepository } from '@/modules/integrations/infra/typeorm-integration-rule.repository';
import {
  createPostgresHarness,
  describePostgres,
  type PostgresHarness,
} from '@/modules/nfe/testing/postgres-harness';
import { SecretsCipherService } from '@/infra/shared/secrets-cipher.service';
import type { CachePort } from '@/infra/redis/cache.port';
import { IntegrationInvoiceCanceller } from './application/integration-invoice-canceller';
import { IntegrationInvoiceIssuer } from './application/integration-invoice-issuer';
import { InvoiceIntakeService } from './application/invoice-intake.service';
import { InvoiceLifecycleService } from './application/invoice-lifecycle.service';
import { InvoiceService } from './application/invoice.service';
import { OutboxService } from './application/outbox.service';
import { InvoiceDomainService } from './domain/invoice-domain.service';
import { TypeOrmInvoiceEventRepository } from './infra/typeorm-invoice-event.repository';
import { TypeOrmInvoiceRepository } from './infra/typeorm-invoice.repository';
import { TypeOrmOutboxRepository } from './infra/typeorm-outbox.repository';

jest.setTimeout(60_000);

const HOTTOK = randomBytes(24).toString('hex');
const DAY = 86_400_000;

const fixture = (name: string, at: number) => {
  const event = JSON.parse(
    readFileSync(
      join(
        __dirname,
        '../integrations/connectors/hotmart/__fixtures__',
        `${name}.json`,
      ),
      'utf8',
    ),
  );
  event.creation_date = at;
  event.data.purchase.approved_date = at;
  return JSON.stringify(event);
};

describePostgres('a delayed Hotmart sale, from webhook to invoice', () => {
  let h: PostgresHarness;
  let connections: ConnectionService;
  let receiver: InboundReceiverService;
  let processor: EventProcessorService;
  const t = (name: string) => `"${h.schema}"."${name}"`;
  const q = (sql: string) => h.admin.query<Array<Record<string, any>>>(sql);

  beforeAll(async () => {
    h = await createPostgresHarness('delayed_issue');
    const registry = new ConnectorRegistry();
    registry.register(new HotmartConnector());
    const cipher = new SecretsCipherService(
      new ConfigService({
        meta: { secretsEncryptionKey: randomBytes(32).toString('base64') },
      }),
    );
    const events = new TypeOrmIntegrationEventRepository(
      h.admin.getRepository(IntegrationEventOrmEntity),
    );
    const operations = new TypeOrmIntegrationOperationRepository(
      h.admin.getRepository(IntegrationOperationOrmEntity),
    );
    const rules = new TypeOrmIntegrationRuleRepository(
      h.admin.getRepository(IntegrationRuleOrmEntity),
    );
    const company = {
      id: h.liveCompanyId,
      municipalityCode: '3550308',
    };
    const companies = {
      findById: () => Promise.resolve(company),
      ensureReady: () => Promise.resolve(company),
    } as unknown as CompanyService;
    connections = new ConnectionService(
      registry,
      new TypeOrmIntegrationConnectionRepository(
        h.admin.getRepository(IntegrationConnectionOrmEntity),
      ),
      rules,
      new CredentialsService(cipher),
      companies,
    );

    const billing = new TypeOrmBillingRepository(h.runtime, h.transactions);
    const invoiceRepo = new TypeOrmInvoiceRepository(h.helper);
    const lifecycle = new InvoiceLifecycleService(
      h.unitOfWork,
      { delete: jest.fn() } as unknown as CachePort,
      new BillingUsageService(billing),
      billing,
      new OutboxService(new TypeOrmOutboxRepository(h.runtime, h.transactions)),
      invoiceRepo,
      new TypeOrmInvoiceEventRepository(h.helper),
      new TypeOrmCreditTransactionRepository(h.helper),
    );
    const invoices = new InvoiceService(
      invoiceRepo,
      {} as never,
      {} as never,
      companies,
      { getActive: () => Promise.resolve({}) } as never,
      {} as never,
      lifecycle,
      { getStatus: () => Promise.resolve({ dailyLimit: null }) } as never,
      new InvoiceIntakeService(companies, new InvoiceDomainService(30)),
      { publish: jest.fn() } as never,
      { isSimulated: () => false } as never,
      new FakeAccountAudit(),
      {} as never,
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
      new IntegrationInvoiceIssuer(invoices, invoiceRepo),
      events,
      new IntegrationInvoiceCanceller(invoices, invoiceRepo),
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
  }, 180_000);
  afterAll(async () => h?.close());

  async function deliver(
    target: { publicId: string; webhookSecret: string },
    body: string,
  ) {
    await receiver.receive(target.publicId, {
      rawBody: Buffer.from(body),
      headers: { 'x-hotmart-hottok': HOTTOK },
      query: { webhookSecret: target.webhookSecret },
    });
    for (let i = 0; i < 5; i++) if ((await processor.runOnce()) === 0) return;
  }
  const reserved = async (): Promise<number> => {
    const [row] = await q(
      `SELECT COALESCE(sum(reserved),0)::int AS n FROM ${t('billing_usage_periods')}`,
    );
    return Number(row.n);
  };

  it('schedules the invoice; a refund cancels it, gives the quota back and never goes to the Receita', async () => {
    const created = await connections.create(h.tenantId, {
      provider: 'hotmart',
      companyId: h.liveCompanyId,
      environment: 'live',
      credentials: { hottok: HOTTOK },
    });
    const { webhookSecret } = connections.toView(created).credentials;
    await connections.validate(h.tenantId, created.id);
    await connections.replaceRules(h.tenantId, created.id, [
      {
        externalProductId: null,
        service: { code: '010101' },
        sendEmail: false,
        allowAnonymousCustomer: true,
        cancelOnRefund: false,
        issueAfterDays: 7,
      },
    ]);
    const { publicId } = await connections.activate(h.tenantId, created.id);
    const target = { publicId, webhookSecret };
    const now = Date.now();

    await deliver(target, fixture('purchase-approved', now));
    const [invoice] = await q(
      `SELECT id, status, scheduled_for FROM ${t('nfse_invoices')}`,
    );
    expect(invoice.status).toBe('queued');
    expect((invoice.scheduled_for as Date).getTime()).toBeGreaterThan(
      now + 5 * DAY,
    );
    const [message] = await q(
      `SELECT available_at FROM ${t('outbox_messages')}`,
    );
    expect(message.available_at).toEqual(invoice.scheduled_for);
    expect(await reserved()).toBe(1);

    await deliver(target, fixture('purchase-refunded', now));
    const [after] = await q(
      `SELECT status, authorized_at FROM ${t('nfse_invoices')}`,
    );
    expect(after).toEqual({ status: 'cancelled', authorized_at: null });
    expect(await reserved()).toBe(0);
    const [credit] = await q(
      `SELECT COALESCE(sum(amount),0)::int AS n FROM ${t('credit_transactions')}`,
    );
    expect(credit.n).toBe(0);
    expect(await q(`SELECT type FROM ${t('outbox_messages')}`)).toEqual([
      { type: 'invoice.calculate-taxes' },
    ]);
    const [sale] = await q(
      `SELECT fiscal_status, block_reason FROM ${t('integration_operations')}`,
    );
    expect(sale).toEqual({
      fiscal_status: 'submitted',
      block_reason: 'refunded_before_issue',
    });
  });
});
