import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { SecretsCipherService } from '@/infra/shared/secrets-cipher.service';
import { integrationAddressRetentionRule } from '@/infra/retention/integration-address-retention';
import { runRetentionRule } from '@/infra/retention/data-retention';
import { runAsSystem } from '@/infra/persistence/typeorm/tenant-context.storage';
import type { CompanyService } from '@/modules/company/application/company.service';
import { IntegrationNfeIssuer } from '@/modules/nfe/application/integration-nfe-issuer';
import { createNfeStack, type NfeStack } from '@/modules/nfe/testing/nfe-stack';
import {
  createPostgresHarness,
  describePostgres,
  type PostgresHarness,
} from '@/modules/nfe/testing/postgres-harness';
import { NfeMarketplacesService } from '@/modules/nfe-marketplaces/application/nfe-marketplaces.service';
import { TypeOrmNfeMarketplaceRepository } from '@/modules/nfe-marketplaces/infra/typeorm-nfe-marketplace.repository';
import { ServiceFavoritesService } from '@/modules/service-favorites/application/service-favorites.service';
import { TypeOrmServiceFavoriteRepository } from '@/modules/service-favorites/infra/typeorm-service-favorite.repository';
import { ApplicationEventBus } from '@/shared/events/application-event-bus';
import { NFE_CANCELLATION_REJECTED } from '@/shared/events/nfe-cancellation.events';
import { ConnectionService } from './application/connection.service';
import { CredentialsService } from './application/credentials.service';
import { EventHandlerService } from './application/event-handler.service';
import { EventProcessorService } from './application/event-processor.service';
import { InboundReceiverService } from './application/inbound-receiver.service';
import { NfeCancellationListener } from './application/nfe-cancellation.listener';
import { OperationEmitter } from './application/operation-emitter.service';
import {
  OperationService,
  type ResolveInput,
} from './application/operation.service';
import { ProductSales } from './application/product-sales.service';
import type { IssueInvoiceCommand } from './domain/invoice-issuance.port';
import { EduzzConnector } from './connectors/eduzz/eduzz.connector';
import { MonetizzeConnector } from './connectors/monetizze/monetizze.connector';
import { PagarmeConnector } from './connectors/pagarme/pagarme.connector';
import { StripeConnector } from './connectors/stripe/stripe.connector';
import { StripeClient } from './connectors/stripe/stripe.client';
import { ConnectorRegistry } from './domain/connector-registry';
import { SavedCustomerPort } from './domain/saved-customer.port';
import { IntegrationConnectionOrmEntity } from './infra/integration-connection.orm-entity';
import { IntegrationEventOrmEntity } from './infra/integration-event.orm-entity';
import { IntegrationOperationOrmEntity } from './infra/integration-operation.orm-entity';
import { IntegrationProductLinkOrmEntity } from './infra/integration-product-link.orm-entity';
import { IntegrationRuleOrmEntity } from './infra/integration-rule.orm-entity';
import { TypeOrmIntegrationConnectionRepository } from './infra/typeorm-integration-connection.repository';
import { TypeOrmIntegrationEventRepository } from './infra/typeorm-integration-event.repository';
import { TypeOrmIntegrationOperationRepository } from './infra/typeorm-integration-operation.repository';
import { TypeOrmIntegrationProductLinkRepository } from './infra/typeorm-integration-product-link.repository';
import { TypeOrmIntegrationRuleRepository } from './infra/typeorm-integration-rule.repository';
import { FakeCancellation } from './testing/fake-cancellation';

jest.setTimeout(120_000);

/** A Pagar.me paid order with a Brazilian shipping address whose number and district are apart. */
function order(
  id: string,
  over: {
    state?: string;
    city?: string;
    amount?: number;
    code?: string;
    description?: string;
  } = {},
) {
  const body = JSON.parse(
    readFileSync(
      join(__dirname, 'connectors/pagarme/__fixtures__/order-paid.json'),
      'utf8',
    ),
  ) as {
    data: Record<string, unknown> & {
      items: Array<Record<string, unknown>>;
      shipping: Record<string, unknown>;
      charges: Array<Record<string, unknown>>;
      customer: Record<string, unknown>;
    };
  };
  const data = body.data;
  data.id = id;
  data.code = id;
  data.amount = over.amount ?? 9270;
  data.items = [
    {
      ...data.items[0],
      code: over.code ?? 'CAN-01',
      description: over.description ?? 'Caneca Esmaltada Branca',
      amount: 3990,
      quantity: 2,
    },
  ];
  data.customer = {
    ...data.customer,
    name: 'Marina Exemplo',
    document: '52998224725',
    email: 'marina@example.com',
  };
  data.shipping = {
    amount: 1290,
    address: {
      line_1: 'Rua das Flores, 10, Centro',
      zip_code: '01001000',
      city: over.city ?? 'São Paulo',
      state: over.state ?? 'SP',
      country: 'BR',
    },
  };
  data.charges = [{ ...data.charges[0], id: `ch_${id}`, amount: data.amount }];
  return JSON.stringify(body);
}

/**
 * A Monetizze paid sale without number and district. Approved (2) and then complete (6) are two
 * notices of the same state, the second one newer; 4 is its refund.
 */
function postback(
  code: string,
  over: {
    status?: 2 | 4 | 6;
    amount?: string;
    quantity?: number;
    taxId?: string;
    buyer?: { nome: string; email: string };
  } = {},
) {
  const body = JSON.parse(
    readFileSync(
      join(__dirname, 'connectors/monetizze/__fixtures__/sale-approved.json'),
      'utf8',
    ),
  ) as {
    produto: Record<string, unknown>;
    venda: Record<string, unknown>;
    comprador: Record<string, unknown>;
  };
  body.produto.codigo = 'CAN-01';
  const venda = {
    ...body.venda,
    codigo: code,
    codigo_status: over.status ?? 2,
    dataFinalizada: `2026-11-${{ 2: 26, 4: 28, 6: 27 }[over.status ?? 2]} 15:00:00`,
    valor: over.amount ?? '92.70',
    quantidade: over.quantity ?? 2,
  };
  const base: Record<string, unknown> = {
    ...body.comprador,
    ...(over.taxId !== undefined ? { cnpj_cpf: over.taxId } : {}),
  };
  delete base.numero;
  delete base.bairro;
  const comprador = { ...base, ...over.buyer };
  return JSON.stringify({ ...body, venda, comprador });
}

const refundOf = (id: string) =>
  JSON.stringify({
    type: 'charge.refunded',
    created_at: '2026-12-31T12:00:00Z',
    data: { id: `ch_${id}`, currency: 'BRL' },
  });

describePostgres('product invoice (NF-e) from a sales integration', () => {
  let h: PostgresHarness;
  let s: NfeStack;
  let connections: ConnectionService;
  let sales: OperationService;
  let emitter: OperationEmitter;
  let receiver: InboundReceiverService;
  let processor: EventProcessorService;
  let favorites: ServiceFavoritesService;
  let operations: TypeOrmIntegrationOperationRepository;
  let listener: NfeCancellationListener;
  const flags = { INTEGRATIONS_NFE_ENABLED: true };
  const issueService = jest.fn<
    Promise<{ invoiceId: string; replay: boolean }>,
    [IssueInvoiceCommand]
  >();
  const t = (name: string) => `"${h.schema}"."${name}"`;

  beforeAll(async () => {
    h = await createPostgresHarness('integnfe');
    const bus = new EventEmitter2();
    s = createNfeStack(h, { bus: new ApplicationEventBus(bus) });
    const company = s.company('test');
    const companies = {
      findById: () => Promise.resolve(company),
      ensureReady: () => Promise.resolve({}),
    } as unknown as CompanyService;
    const config = {
      get: (key: string) => flags[key as keyof typeof flags],
    } as unknown as ConfigService;
    const registry = new ConnectorRegistry();
    registry.register(new PagarmeConnector());
    registry.register(new MonetizzeConnector());
    registry.register(new EduzzConnector());
    registry.register(new StripeConnector(new StripeClient()));
    const cipher = new SecretsCipherService(
      new ConfigService({
        meta: { secretsEncryptionKey: randomBytes(32).toString('base64') },
      }),
    );
    const db = h.runtime;
    const events = new TypeOrmIntegrationEventRepository(
      db.getRepository(IntegrationEventOrmEntity),
    );
    operations = new TypeOrmIntegrationOperationRepository(
      db.getRepository(IntegrationOperationOrmEntity),
    );
    const rules = new TypeOrmIntegrationRuleRepository(
      db.getRepository(IntegrationRuleOrmEntity),
    );
    favorites = new ServiceFavoritesService(
      new TypeOrmServiceFavoriteRepository(db),
    );
    const products = new ProductSales(
      config,
      new TypeOrmIntegrationProductLinkRepository(
        db.getRepository(IntegrationProductLinkOrmEntity),
      ),
      operations,
      favorites,
      companies,
      new NfeMarketplacesService(new TypeOrmNfeMarketplaceRepository(db)),
      new IntegrationNfeIssuer(
        s.intake,
        s.cancelService,
        s.resubmit,
        s.documents,
      ),
    );
    connections = new ConnectionService(
      registry,
      new TypeOrmIntegrationConnectionRepository(
        db.getRepository(IntegrationConnectionOrmEntity),
      ),
      rules,
      new CredentialsService(cipher),
      companies,
      undefined,
      products,
    );
    class NoSavedCustomers extends SavedCustomerPort {
      find = () => Promise.resolve(null);
      findByEmail = () => Promise.resolve([]);
    }
    emitter = new OperationEmitter(
      connections,
      operations,
      rules,
      { issue: issueService },
      events,
      new FakeCancellation(),
      undefined,
      new NoSavedCustomers(),
      undefined,
      registry,
      products,
    );
    listener = new NfeCancellationListener(emitter);
    bus.on(NFE_CANCELLATION_REJECTED, (event: never) => {
      void listener.handle(event);
    });
    sales = new OperationService(
      operations,
      emitter,
      events,
      rules,
      { record: () => Promise.resolve() },
      connections,
      products,
    );
    receiver = new InboundReceiverService(
      registry,
      connections,
      events,
      cipher,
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
    await h.close();
  });

  beforeEach(async () => {
    flags.INTEGRATIONS_NFE_ENABLED = true;
    issueService
      .mockReset()
      .mockImplementation(() =>
        Promise.resolve({ invoiceId: randomUUID(), replay: false }),
      );
    s.redis.values.clear();
    s.redis.sets.clear();
    await h.admin.query(`DELETE FROM ${t('integration_events')}`);
    await h.admin.query(`DELETE FROM ${t('integration_operations')}`);
    await h.admin.query(`DELETE FROM ${t('integration_connections')}`);
    await h.admin.query(`DELETE FROM ${t('service_favorites')}`);
    await h.admin.query(`DELETE FROM ${t('nfe_document_events')}`);
    await h.admin.query(`DELETE FROM ${t('nfe_document_history')}`);
    await h.admin.query(`DELETE FROM ${t('nfe_document_items')}`);
    await h.admin.query(`DELETE FROM ${t('nfe_documents')}`);
    await h.admin.query(`DELETE FROM ${t('outbox_messages')}`);
  });

  const product = (over: Record<string, unknown> = {}) =>
    favorites.create(h.companyId, h.tenantId, {
      kind: 'product',
      label: 'Caneca',
      description: 'Caneca esmaltada',
      code: 'can-01',
      ncm: '69120000',
      cfop: '5102',
      cfopInterstate: '6108',
      unit: 'UN',
      unitPrice: 39.9,
      ...over,
    });

  async function connect(
    options: {
      noteType?: 'nfse' | 'nfe';
      cancelOnRefund?: boolean;
      provider?: 'pagarme' | 'monetizze';
    } = {},
  ) {
    const provider = options.provider ?? 'pagarme';
    const created = await connections.create(h.tenantId, {
      provider,
      companyId: h.companyId,
      environment: 'test',
      // The key the Monetizze fixture carries in its body.
      credentials:
        provider === 'monetizze'
          ? { chaveUnica: 'chave-unica-fake-0123456789abcdef' }
          : {},
      noteType: options.noteType ?? 'nfe',
    });
    await connections.validate(h.tenantId, created.id);
    await connections.replaceRules(h.tenantId, created.id, [
      {
        externalProductId: null,
        service: { code: '010101' },
        sendEmail: true,
        allowAnonymousCustomer: true,
        cancelOnRefund: options.cancelOnRefund ?? false,
        issueAfterDays: 0,
      },
    ]);
    const active = await connections.activate(h.tenantId, created.id);
    const { webhookSecret } = connections.toView(active).credentials;
    return { id: active.id, publicId: active.publicId, webhookSecret };
  }
  type Auth = Awaited<ReturnType<typeof connect>>;

  const send = async (auth: Auth, body: string) => {
    await receiver.receive(auth.publicId, {
      rawBody: Buffer.from(body),
      headers: {},
      query: { webhookSecret: auth.webhookSecret },
    });
    for (let i = 0; i < 5; i++) if ((await processor.runOnce()) === 0) return;
  };

  const sale = async (auth: Auth) => {
    const [row] = await operations.listByConnection(auth.id, h.tenantId, 10);
    return row;
  };
  const notes = async () =>
    (
      await h.admin.query<Array<{ n: number }>>(
        `SELECT count(*)::int AS n FROM ${t('nfe_documents')}`,
      )
    )[0].n;

  /** Pagar.me sends number and district in one line: the client completes them. */
  const completeAddress = (operationId: string) =>
    sales.resolve(h.tenantId, operationId, {
      product: {
        address: {
          street: 'Rua das Flores',
          number: '10',
          district: 'Centro',
        },
      },
    });

  it('waits for number and district, then issues one NF-e with the sale values', async () => {
    await product();
    const auth = await connect();
    await send(auth, order('or_1'));
    expect(await sale(auth)).toMatchObject({
      noteType: 'nfe',
      fiscalStatus: 'needs_attention',
      blockReason: 'recipient_address_missing',
    });
    expect(await notes()).toBe(0);

    const { outcome, operation } = await completeAddress((await sale(auth)).id);
    expect(outcome.state).toBe('processed');
    expect(operation.fiscalStatus).toBe('submitted');
    expect(await notes()).toBe(1);
    const row = await s.row(operation.invoiceId!);
    expect(row).toMatchObject({
      status: 'queued',
      external_id: 'pagarme:or_1',
    });
    await s.dispatch('nfe.emit', operation.invoiceId!);
    expect(await s.row(operation.invoiceId!)).toMatchObject({
      status: 'authorized',
    });
    expect(operation.emissionRequest).toMatchObject({
      indPres: 2,
      recipient: {
        taxId: '52998224725',
        indIeDest: 9,
        address: { cityCode: '3550308', city: 'São Paulo', state: 'SP' },
      },
      items: [
        {
          code: 'can-01',
          cfop: '5102',
          ncm: '69120000',
          quantity: 2,
          unitPrice: 39.9,
          freight: 12.9,
        },
      ],
      payments: [{ tPag: '03', amount: 92.7 }],
    });
  });

  it('a redelivery, two concurrent runs and a retry never make a second NF-e', async () => {
    await product();
    const auth = await connect();
    await send(auth, order('or_2'));
    const id = (await sale(auth)).id;
    await Promise.allSettled([completeAddress(id), completeAddress(id)]);
    const current = (await operations.findById(id, h.tenantId))!;
    await Promise.all([
      emitter.run({ ...current, invoiceId: null }),
      emitter.run({ ...current, invoiceId: null }),
    ]);
    await send(auth, order('or_2'));
    // As if the process had died before recording the id.
    await h.admin.query(
      `UPDATE ${t('integration_operations')} SET invoice_id = NULL, fiscal_status = 'none' WHERE id = $1`,
      [id],
    );
    await emitter.run((await operations.findById(id, h.tenantId))!);
    expect(await notes()).toBe(1);
    expect((await sale(auth)).invoiceId).toBe(current.invoiceId);
  });

  it('links by code only when one product has it; otherwise the client links, and deleting the product unlinks', async () => {
    const auth = await connect();
    await send(auth, order('or_3', { code: 'XYZ' }));
    await completeAddress((await sale(auth)).id);
    expect(await sale(auth)).toMatchObject({
      blockReason: 'product_link_missing',
    });
    const saved = await product({ code: 'OTHER' });
    const [seen] = await connections.soldProducts(h.tenantId, auth.id);
    expect(seen).toMatchObject({ key: 'id:XYZ', product: null });
    await expect(
      connections.linkProducts(h.tenantId, auth.id, [
        { key: seen.key, productId: randomUUID() },
      ]),
    ).rejects.toMatchObject({
      response: { code: 'INTEGRATION_PRODUCT_UNKNOWN' },
    });
    const linked = await connections.linkProducts(h.tenantId, auth.id, [
      { key: seen.key, productId: saved.id },
    ]);
    expect(linked[0]).toMatchObject({
      source: 'manual',
      product: { id: saved.id },
    });

    await favorites.delete(saved.id, h.companyId, h.tenantId);
    const [after] = await connections.soldProducts(h.tenantId, auth.id);
    expect(after.product).toBeNull();
  });

  it('another workspace sees neither the connection, its links nor the sale', async () => {
    await product();
    const auth = await connect();
    await send(auth, order('or_4'));
    const id = (await sale(auth)).id;
    const other = randomUUID();
    await expect(
      connections.soldProducts(other, auth.id),
    ).rejects.toMatchObject({ response: { code: 'CONNECTION_NOT_FOUND' } });
    await expect(sales.detail(other, id)).rejects.toMatchObject({
      response: { code: 'OPERATION_NOT_FOUND' },
    });
    await completeAddress(id);
    await connections.linkProducts(h.tenantId, auth.id, [
      {
        key: 'id:CAN-01',
        productId: (await favorites.list(h.companyId, h.tenantId, 'product'))[0]
          .id,
      },
    ]);
    const visible = await h.runtime.transaction(async (manager) => {
      await manager.query(
        "SELECT set_config('app.current_tenant_id', $1, true)",
        [other],
      );
      return manager.query<unknown[]>(
        `SELECT * FROM ${t('integration_product_links')}`,
      );
    });
    expect(visible).toEqual([]);
  });

  it('uses the other-state CFOP, and waits for the fiscal data the product lacks', async () => {
    const saved = await product({ cfopInterstate: null });
    const auth = await connect();
    await send(auth, order('or_5', { state: 'RJ', city: 'Niteroi' }));
    const id = (await sale(auth)).id;
    await completeAddress(id);
    expect(await sale(auth)).toMatchObject({
      blockReason: 'product_data_missing',
    });
    await favorites.update(saved.id, h.companyId, h.tenantId, {
      cfopInterstate: '6108',
    });
    await sales.retry(h.tenantId, id);
    expect((await sale(auth)).emissionRequest).toMatchObject({
      recipient: { address: { cityCode: '3303302', city: 'Niterói' } },
      items: [{ cfop: '6108' }],
    });
  });

  it('a product saved only with its name waits for the fiscal data', async () => {
    await product({ ncm: null, unitPrice: null });
    const auth = await connect();
    await send(auth, order('or_12'));
    await completeAddress((await sale(auth)).id);
    expect(await sale(auth)).toMatchObject({
      blockReason: 'product_data_missing',
    });
    expect(await notes()).toBe(0);
  });

  it('a total that does not match waits; saving does not issue; "issue anyway" does, without taking any fee off', async () => {
    await product();
    const auth = await connect();
    await send(auth, order('or_6', { amount: 9000 }));
    const id = (await sale(auth)).id;
    await completeAddress(id);
    expect(await sale(auth)).toMatchObject({ blockReason: 'amount_mismatch' });
    expect((await sales.detail(h.tenantId, id)).product).toMatchObject({
      productsCents: 7980,
      freightCents: 1290,
      totalCents: 9270,
      paidCents: 9000,
      differenceCents: 270,
    });
    await sales.resolve(h.tenantId, id, {
      product: { discountCents: 270, issue: false },
    });
    expect(await sale(auth)).toMatchObject({ blockReason: 'ready_to_issue' });
    await send(auth, order('or_6', { amount: 9000 }));
    expect(await notes()).toBe(0);
    await sales.resolve(h.tenantId, id, {
      product: { discountCents: 0, issueAnyway: true },
    });
    expect(await notes()).toBe(1);
    expect((await sale(auth)).emissionRequest).toMatchObject({
      payments: [{ amount: 92.7 }],
    });
  });

  describe('a newer notice of the same state, over what the client typed', () => {
    const address = { number: '10', district: 'Centro' };
    const values = {
      discountCents: 100,
      freightCents: 1000,
      otherCents: 50,
      paidCents: 9000,
    };
    const newer = new Date('2026-11-27T18:00:00Z');

    /** A sale saved without issuing, with everything the client can type. */
    async function saved(code: string) {
      const caneca = await product();
      const auth = await connect({ provider: 'monetizze' });
      await send(auth, postback(code));
      await sales.resolve(h.tenantId, (await sale(auth)).id, {
        product: {
          address,
          ...values,
          links: [{ item: 0, productId: caneca.id }],
          issueAnyway: true,
          issue: false,
        },
      });
      const current = await sale(auth);
      expect(current).toMatchObject({ blockReason: 'ready_to_issue' });
      const before = current.snapshot.productOverride!;
      expect(before).toMatchObject({
        address,
        ...values,
        items: { '0': caneca.id },
        acceptedDifference: { paidCents: 9000 },
      });
      return { auth, before };
    }

    it('keeps all of it when the items are the same, and does not issue', async () => {
      const { auth, before } = await saved('9100001');
      await send(auth, postback('9100001', { status: 6 }));
      const after = await sale(auth);
      expect(after.snapshot.occurredAt).toEqual(newer);
      expect(after.snapshot.productOverride).toEqual(before);
      expect(after).toMatchObject({ blockReason: 'ready_to_issue' });
      expect(await notes()).toBe(0);
    });

    it('drops the links and the accepted difference when the items changed, and does not issue', async () => {
      const { auth } = await saved('9100002');
      await send(auth, postback('9100002', { status: 6, quantity: 3 }));
      const after = await sale(auth);
      expect(after.snapshot.items[0].soldQuantity).toBe(3);
      expect(after.snapshot.productOverride).toEqual({ address, ...values });
      expect(after).toMatchObject({ blockReason: 'ready_to_issue' });
      expect(await notes()).toBe(0);
    });

    it('a service invoice sale takes the new notice whole, as before', async () => {
      const auth = await connect({ provider: 'monetizze', noteType: 'nfse' });
      // Without a document the rule holds the sale: only what is stored matters here.
      await h.admin.query(
        `UPDATE ${t('integration_rules')} SET allow_anonymous_customer = false`,
      );
      await send(auth, postback('9100003', { taxId: '' }));
      await h.admin.query(
        `UPDATE ${t('integration_operations')}
         SET snapshot = jsonb_set(snapshot, '{productOverride}', '{"freightCents":1}')`,
      );
      await send(auth, postback('9100003', { status: 6, taxId: '' }));
      const after = await sale(auth);
      expect(after.snapshot.occurredAt).toEqual(newer);
      expect(after.snapshot.productOverride).toBeUndefined();
    });
  });

  describe('a newer notice of the same state, over the buyer and the e-mail choice', () => {
    const typed = {
      name: 'Joana Digitada',
      email: 'joana@example.com',
      taxId: '11144477735',
    };
    const platform = { nome: 'Outro Nome', email: 'outro@example.com' };

    /** A sale without the buyer's document, saved without issuing. */
    async function saved(code: string, input: ResolveInput) {
      const caneca = await product();
      const auth = await connect({ provider: 'monetizze' });
      await h.admin.query(
        `UPDATE ${t('integration_rules')} SET allow_anonymous_customer = false`,
      );
      await send(auth, postback(code, { taxId: '' }));
      await sales.resolve(h.tenantId, (await sale(auth)).id, {
        ...input,
        product: {
          address: { number: '10', district: 'Centro' },
          links: [{ item: 0, productId: caneca.id }],
          issue: false,
        },
      });
      return auth;
    }

    it.each([
      ['the same items', '9200001', 2],
      ['other items', '9200002', 3],
    ])(
      'keeps the typed buyer with %s, and does not issue',
      async (_, code, quantity) => {
        const auth = await saved(code, { customer: typed });
        await send(
          auth,
          postback(code, {
            status: 6,
            quantity,
            taxId: '',
            buyer: platform,
          }),
        );
        const after = await sale(auth);
        expect(after.snapshot.items[0].soldQuantity).toBe(quantity);
        expect(after.snapshot.customer).toEqual({
          ...typed,
          taxIdMasked: false,
        });
        expect(after.snapshot.customerConfirmed).toBe(true);
        expect(after).toMatchObject({ fiscalStatus: 'needs_attention' });
        expect(after.blockReason).not.toBe('customer_tax_id_missing');
        expect(await notes()).toBe(0);
      },
    );

    it('keeps the buyer filled in through the customer route', async () => {
      const auth = await connect({ provider: 'monetizze' });
      await h.admin.query(
        `UPDATE ${t('integration_rules')} SET allow_anonymous_customer = false`,
      );
      await send(auth, postback('9200003', { taxId: '' }));
      await sales.completeCustomer(h.tenantId, (await sale(auth)).id, typed);
      await send(
        auth,
        postback('9200003', { status: 6, taxId: '', buyer: platform }),
      );
      expect((await sale(auth)).snapshot.customer).toEqual({
        ...typed,
        taxIdMasked: false,
      });
    });

    it('keeps the buyer, the e-mail choice and the corrections when a pending sale is paid', async () => {
      const auth = await saved('9200006', { sendEmail: false });
      // Monetizze sends no pending notice (Mercado Pago does): set the state by hand.
      await h.admin.query(
        `UPDATE ${t('integration_operations')} SET commercial_state = 'pending'`,
      );
      const { id, snapshot: before } = await sale(auth);
      await sales.completeCustomer(h.tenantId, id, typed);
      await send(
        auth,
        postback('9200006', { status: 6, taxId: '', buyer: platform }),
      );
      const after = await sale(auth);
      expect(after.commercialState).toBe('paid');
      expect(after.snapshot.occurredAt).toEqual(
        new Date('2026-11-27T18:00:00Z'),
      );
      expect(after.snapshot.customer).toEqual({
        ...typed,
        taxIdMasked: false,
      });
      expect(after.snapshot.customerConfirmed).toBe(true);
      expect(after.snapshot.sendEmailOverride).toBe(false);
      expect(before.productOverride).toBeDefined();
      expect(after.snapshot.productOverride).toEqual(before.productOverride);
    });

    it('keeps the choice of not sending the e-mail, also when it is issued', async () => {
      const auth = await saved('9200004', {
        customer: typed,
        sendEmail: false,
      });
      await send(auth, postback('9200004', { status: 6, taxId: '' }));
      const after = await sale(auth);
      expect(after.snapshot.sendEmailOverride).toBe(false);
      expect(await notes()).toBe(0);

      await sales.resolve(h.tenantId, after.id, {
        product: { issueAnyway: true },
      });
      const issued = await sale(auth);
      expect(await notes()).toBe(1);
      expect(JSON.stringify(issued.emissionRequest)).not.toContain(
        'customerConfirmed',
      );
      expect(issued.emissionRequest).toMatchObject({
        recipient: { name: typed.name },
      });
    });

    it('takes the new buyer of the platform when nobody typed one', async () => {
      const auth = await saved('9200005', { sendEmail: false });
      await send(
        auth,
        postback('9200005', { status: 6, taxId: typed.taxId, buyer: platform }),
      );
      const after = await sale(auth);
      expect(after.snapshot.customer).toMatchObject({
        name: platform.nome,
        email: platform.email,
        taxId: typed.taxId,
      });
      expect(after.snapshot.customerConfirmed).toBeUndefined();
      expect(after.snapshot.sendEmailOverride).toBe(false);
    });
  });

  describe('a newer notice of the same state, on a service invoice sale', () => {
    const typed = {
      name: 'Joana Digitada',
      email: 'joana@example.com',
      taxId: '11144477735',
    };
    const platform = { nome: 'Outro Nome', email: 'outro@example.com' };
    const service = { code: '020202', description: 'Mentoria digitada' };

    /** A sale held because the buyer's document is missing. */
    async function held(code: string, cancelOnRefund = false) {
      const auth = await connect({
        provider: 'monetizze',
        noteType: 'nfse',
        cancelOnRefund,
      });
      await h.admin.query(
        `UPDATE ${t('integration_rules')} SET allow_anonymous_customer = false`,
      );
      await send(auth, postback(code, { taxId: '' }));
      return { auth, id: (await sale(auth)).id };
    }

    it('keeps the typed buyer, the e-mail choice and the service, with the new values', async () => {
      const { auth, id } = await held('9300001');
      // What `resolve` stores, without asking for the note yet.
      await operations.applyResolution(id, h.tenantId, {
        customer: { ...typed, taxIdMasked: false },
        service,
        sendEmail: false,
      });
      await send(
        auth,
        postback('9300001', {
          status: 6,
          amount: '80.00',
          quantity: 3,
          taxId: '',
          buyer: platform,
        }),
      );
      const after = await sale(auth);
      expect(after.snapshot).toMatchObject({
        amountCents: 8000,
        occurredAt: new Date('2026-11-27T18:00:00Z'),
        customer: typed,
        customerConfirmed: true,
        sendEmailOverride: false,
        serviceOverride: service,
      });
      expect(issueService).toHaveBeenCalledTimes(1);
      const [[{ request }]] = issueService.mock.calls;
      expect(request).toMatchObject({
        amount: 80,
        customer: { name: typed.name, taxId: typed.taxId },
        service,
        email: false,
      });
      expect(JSON.stringify(request)).not.toContain('customerConfirmed');
    });

    it('keeps the buyer filled in through the customer route', async () => {
      const { auth, id } = await held('9300002');
      await sales.completeCustomer(h.tenantId, id, typed);
      await send(
        auth,
        postback('9300002', { status: 6, taxId: '', buyer: platform }),
      );
      expect((await sale(auth)).snapshot.customer).toEqual({
        ...typed,
        taxIdMasked: false,
      });
    });

    it('takes the new buyer of the platform when nobody typed one', async () => {
      const { auth, id } = await held('9300003');
      await operations.applyResolution(id, h.tenantId, {
        service,
        sendEmail: false,
      });
      await send(
        auth,
        postback('9300003', { status: 6, taxId: '', buyer: platform }),
      );
      const { snapshot } = await sale(auth);
      expect(snapshot.customer).toMatchObject({
        name: platform.nome,
        email: platform.email,
      });
      expect(snapshot.customer?.taxId).toBeFalsy();
      expect(snapshot.customerConfirmed).toBeUndefined();
      expect(snapshot.sendEmailOverride).toBe(false);
      expect(snapshot.serviceOverride).toEqual(service);
    });

    it('does not change the request of a note already asked for', async () => {
      const { auth, id } = await held('9300004');
      await sales.resolve(h.tenantId, id, {
        customer: typed,
        service,
        sendEmail: false,
      });
      const before = await sale(auth);
      expect(issueService).toHaveBeenCalledTimes(1);
      await send(
        auth,
        postback('9300004', {
          status: 6,
          amount: '80.00',
          taxId: '',
          buyer: platform,
        }),
      );
      const after = await sale(auth);
      expect(after.snapshot.amountCents).toBe(8000);
      expect(after.emissionRequest).toEqual(before.emissionRequest);
      expect(after.invoiceId).toBe(before.invoiceId);
      expect(issueService).toHaveBeenCalledTimes(1);
    });

    /** The same sale, still waiting for the payment. */
    async function pending(code: string) {
      const waiting = await held(code);
      // Monetizze sends no pending notice (Mercado Pago does): set the state by hand.
      await h.admin.query(
        `UPDATE ${t('integration_operations')} SET commercial_state = 'pending'`,
      );
      return waiting;
    }

    it('keeps what was typed on a pending sale when it becomes paid', async () => {
      const { auth, id } = await pending('9300005');
      await sales.completeCustomer(h.tenantId, id, typed);
      // The routes of a pending sale only take the buyer: the rest is stored directly.
      await operations.applyResolution(id, h.tenantId, {
        service,
        sendEmail: false,
      });
      await send(
        auth,
        postback('9300005', {
          status: 6,
          amount: '80.00',
          taxId: '',
          buyer: platform,
        }),
      );
      const after = await sale(auth);
      expect(after.commercialState).toBe('paid');
      expect(after.snapshot).toMatchObject({
        amountCents: 8000,
        customer: typed,
        customerConfirmed: true,
        sendEmailOverride: false,
        serviceOverride: service,
      });
      expect(issueService).toHaveBeenCalledTimes(1);
      const [[{ request }]] = issueService.mock.calls;
      expect(request).toMatchObject({
        amount: 80,
        customer: { name: typed.name, taxId: typed.taxId },
        service,
        email: false,
      });
    });

    it('takes the buyer of the payment notice when nobody typed one before', async () => {
      const { auth } = await pending('9300006');
      await send(
        auth,
        postback('9300006', {
          status: 6,
          taxId: typed.taxId,
          buyer: platform,
        }),
      );
      const { commercialState, snapshot } = await sale(auth);
      expect(commercialState).toBe('paid');
      expect(snapshot.customer).toMatchObject({
        name: platform.nome,
        email: platform.email,
        taxId: typed.taxId,
      });
      expect(snapshot.customerConfirmed).toBeUndefined();
    });

    it('asks for no note when a typed sale without one is refunded', async () => {
      const { auth, id } = await held('9300007', true);
      await operations.applyResolution(id, h.tenantId, {
        customer: { ...typed, taxIdMasked: false },
      });
      await send(auth, postback('9300007', { status: 4, taxId: '' }));
      expect(await sale(auth)).toMatchObject({
        commercialState: 'refunded',
        fiscalStatus: 'blocked',
        blockReason: 'refunded',
        invoiceId: null,
      });
      expect(issueService).not.toHaveBeenCalled();
    });

    it('asks to cancel the note of a typed sale that is refunded', async () => {
      const { auth, id } = await held('9300008', true);
      await sales.resolve(h.tenantId, id, { customer: typed, service });
      const before = await sale(auth);
      await send(
        auth,
        postback('9300008', { status: 4, taxId: '', buyer: platform }),
      );
      const after = await sale(auth);
      expect(after).toMatchObject({
        commercialState: 'refunded',
        blockReason: 'cancel_requested',
        invoiceId: before.invoiceId,
      });
      expect(after.emissionRequest).toEqual(before.emissionRequest);
      expect(issueService).toHaveBeenCalledTimes(1);
    });
  });

  it('a refund before the note means no note', async () => {
    await product();
    const auth = await connect({ cancelOnRefund: true });
    await send(auth, order('or_7'));
    await send(auth, refundOf('or_7'));
    expect(await sale(auth)).toMatchObject({
      commercialState: 'refunded',
    });
    await expect(completeAddress((await sale(auth)).id)).rejects.toMatchObject({
      response: { code: 'OPERATION_NOT_RESOLVABLE' },
    });
    expect(await notes()).toBe(0);
  });

  it('a refund after it cancels, and a refusal of the SEFAZ leaves the sale waiting', async () => {
    await product();
    const auth = await connect({ cancelOnRefund: true });
    await send(auth, order('or_8'));
    const { operation } = await completeAddress((await sale(auth)).id);
    await s.dispatch('nfe.emit', operation.invoiceId!);
    s.hooks.beforeEvent = () => ({
      kind: 'rejected',
      code: '501',
      message: 'Rejeicao: Prazo de cancelamento superior ao previsto',
    });
    await send(auth, refundOf('or_8'));
    expect(await sale(auth)).toMatchObject({ blockReason: 'cancel_requested' });
    await s.dispatch('nfe.cancel', operation.invoiceId!);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(await s.row(operation.invoiceId!)).toMatchObject({
      status: 'authorized',
    });
    expect(await sale(auth)).toMatchObject({
      fiscalStatus: 'needs_attention',
      blockReason: 'cancel_failed',
    });
    s.hooks.beforeEvent = undefined;
  });

  it('changing the kind only applies to the sales that arrive afterwards', async () => {
    await product();
    const auth = await connect();
    await send(auth, order('or_9'));
    await connections.updateSettings(h.tenantId, auth.id, { noteType: 'nfse' });
    await send(auth, order('or_9'));
    expect(await sale(auth)).toMatchObject({ noteType: 'nfe' });
  });

  it('with the switch off nothing offers or accepts nfe', async () => {
    const auth = await connect();
    flags.INTEGRATIONS_NFE_ENABLED = false;
    await expect(
      connections.updateSettings(h.tenantId, auth.id, { noteType: 'nfe' }),
    ).rejects.toMatchObject({ response: { code: 'INTEGRATION_NFE_DISABLED' } });
    await expect(
      connections.create(h.tenantId, {
        provider: 'pagarme',
        companyId: h.companyId,
        environment: 'test',
        credentials: {},
        noteType: 'nfe',
      }),
    ).rejects.toMatchObject({ response: { code: 'INTEGRATION_NFE_DISABLED' } });
    await send(auth, order('or_10'));
    expect(await sale(auth)).toMatchObject({
      blockReason: 'product_invoice_disabled',
    });
    expect(await notes()).toBe(0);
  });

  it('a platform without items and address does not offer it, and a delayed rule cannot be combined', async () => {
    await expect(
      connections.create(h.tenantId, {
        provider: 'stripe',
        companyId: h.companyId,
        environment: 'test',
        credentials: { restrictedKey: 'rk_test_x' },
        noteType: 'nfe',
      }),
    ).rejects.toMatchObject({ status: expect.any(Number) as number });
    const auth = await connect();
    await expect(
      connections.replaceRules(h.tenantId, auth.id, [
        {
          externalProductId: null,
          service: { code: '010101' },
          sendEmail: true,
          allowAnonymousCustomer: false,
          cancelOnRefund: false,
          issueAfterDays: 7,
        },
      ]),
    ).rejects.toMatchObject({
      response: { code: 'INTEGRATION_NFE_SCHEDULE_UNSUPPORTED' },
    });
  });

  it('retention erases only the address of a sale idle for 90 days', async () => {
    const auth = await connect();
    await send(auth, order('or_11'));
    const id = (await sale(auth)).id;
    await completeAddress(id);
    const run = (now: Date) =>
      runAsSystem('data_retention', () =>
        runRetentionRule(
          h.admin,
          integrationAddressRetentionRule(`"${h.schema}"`, now),
          true,
          () => undefined,
        ),
      );
    expect((await run(new Date())).deleted).toBe(0);
    const later = new Date(Date.now() + 91 * 24 * 3600 * 1000);
    expect((await run(later)).deleted).toBe(1);
    const after = (await operations.findById(id, h.tenantId))!;
    expect(after.snapshot.deliveryAddress).toBeUndefined();
    expect(after.snapshot.productOverride).toEqual({});
    expect(after.snapshot.customer?.taxId).toBe('52998224725');
    expect((await run(later)).matched).toBe(0);
  });
});
