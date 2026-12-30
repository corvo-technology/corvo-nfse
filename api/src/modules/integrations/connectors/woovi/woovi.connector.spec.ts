import { createSign, generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { WooviConnector } from './woovi.connector';
import { WooviClient } from './woovi.client';
import {
  ConnectorAuthError,
  ConnectorTransientError,
} from '../../domain/connector';
import type { WooviPublicKeyProvider } from './woovi-public-key.provider';
import { planEmission } from '../../domain/emission-planner';
import {
  ConnectorDataError,
  type ConnectionView,
  type OperationDelivery,
} from '../../domain/connector';

const fixture = (name: string) =>
  readFileSync(join(__dirname, '__fixtures__', name), 'utf8');
const keyPair = () =>
  generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
const sign = (body: string, privateKey: string) =>
  createSign('sha256').update(body).sign(privateKey, 'base64');

const connection: ConnectionView = {
  publicId: 'pub',
  environment: 'test',
  externalAccountId: 'woovi:abc',
  credentials: {},
};
const req = (body: string, signature?: string) => ({
  rawBody: Buffer.from(body),
  headers: signature ? { 'x-webhook-signature': signature } : {},
  query: {},
});

function setup(keys: string[][] = []) {
  const queue = [...keys];
  const provider = {
    getKeys: jest
      .fn()
      .mockImplementation(() =>
        Promise.resolve(queue.length > 1 ? queue.shift()! : queue[0]),
      ),
  } as unknown as WooviPublicKeyProvider & { getKeys: jest.Mock };
  return { connector: new WooviConnector(provider), provider };
}

describe('WooviConnector.authenticate', () => {
  const body = fixture('charge-completed.json');
  it('accepts a body signed with a published key', async () => {
    const { publicKey, privateKey } = keyPair();
    const { connector } = setup([[publicKey]]);
    await expect(
      connector.authenticate(req(body, sign(body, privateKey)), connection),
    ).resolves.toEqual({ ok: true });
  });
  it('accepts when any key of the list verifies (key rotation)', async () => {
    const other = keyPair();
    const current = keyPair();
    const { connector } = setup([[other.publicKey, current.publicKey]]);
    await expect(
      connector.authenticate(
        req(body, sign(body, current.privateKey)),
        connection,
      ),
    ).resolves.toEqual({ ok: true });
  });
  it('rejects a body altered by one byte', async () => {
    const { publicKey, privateKey } = keyPair();
    const { connector } = setup([[publicKey]]);
    const result = await connector.authenticate(
      req(body + ' ', sign(body, privateKey)),
      connection,
    );
    expect(result).toEqual({ ok: false, reason: 'bad_signature' });
  });
  it('rejects a missing signature header without fetching keys', async () => {
    const { connector, provider } = setup([[keyPair().publicKey]]);
    await expect(
      connector.authenticate(req(body), connection),
    ).resolves.toEqual({ ok: false, reason: 'missing_signature' });
    expect(provider.getKeys).not.toHaveBeenCalled();
  });
  it('rejects a signature made by a key that is not published, after refreshing the list once', async () => {
    const stranger = keyPair();
    const { connector, provider } = setup([[keyPair().publicKey]]);
    const result = await connector.authenticate(
      req(body, sign(body, stranger.privateKey)),
      connection,
    );
    expect(result).toEqual({ ok: false, reason: 'bad_signature' });
    expect(provider.getKeys).toHaveBeenCalledTimes(2);
    expect(provider.getKeys).toHaveBeenNthCalledWith(2, 'test', true);
  });
  it('accepts a signature made with a key that only appears after the forced refresh', async () => {
    const rotated = keyPair();
    const { connector, provider } = setup([
      [keyPair().publicKey],
      [rotated.publicKey],
    ]);
    await expect(
      connector.authenticate(
        req(body, sign(body, rotated.privateKey)),
        connection,
      ),
    ).resolves.toEqual({ ok: true });
    expect(provider.getKeys).toHaveBeenCalledTimes(2);
  });
  it('garbage in the signature header is a plain rejection', async () => {
    const { connector } = setup([[keyPair().publicKey]]);
    await expect(
      connector.authenticate(req(body, '%%%not-base64%%%'), connection),
    ).resolves.toEqual({ ok: false, reason: 'bad_signature' });
  });
});

describe('WooviConnector.authenticate with the webhook token', () => {
  const body = fixture('charge-completed.json');
  const TOKEN = 'tok_0123456789abcdef';
  const withToken: ConnectionView = {
    ...connection,
    credentials: { webhookToken: TOKEN },
  };
  const request = (headers: Record<string, string>) => ({
    rawBody: Buffer.from(body),
    headers,
    query: {},
  });

  it('accepts the token in the Authorization header, with or without Bearer, even when no signature header comes', async () => {
    const { connector, provider } = setup([[keyPair().publicKey]]);
    for (const value of [TOKEN, `Bearer ${TOKEN}`])
      await expect(
        connector.authenticate(request({ authorization: value }), withToken),
      ).resolves.toEqual({ ok: true });
    expect(provider.getKeys).not.toHaveBeenCalled();
  });
  it('rejects a missing or wrong token, whatever the signature says', async () => {
    const { publicKey, privateKey } = keyPair();
    const { connector } = setup([[publicKey]]);
    const signature = sign(body, privateKey);
    const attempts: Array<Record<string, string>> = [
      { 'x-webhook-signature': signature },
      { authorization: 'nope', 'x-webhook-signature': signature },
      { authorization: `Bearer ${TOKEN}x` },
    ];
    for (const headers of attempts)
      await expect(
        connector.authenticate(request(headers), withToken),
      ).resolves.toEqual({ ok: false, reason: 'bad_token' });
  });
  it('a signature that comes must still be valid', async () => {
    const { connector } = setup([[keyPair().publicKey]]);
    await expect(
      connector.authenticate(
        request({ authorization: TOKEN, 'x-webhook-signature': 'AAAA' }),
        withToken,
      ),
    ).resolves.toEqual({ ok: false, reason: 'bad_signature' });
  });
  it('accepts the token together with a valid signature', async () => {
    const { publicKey, privateKey } = keyPair();
    const { connector } = setup([[publicKey]]);
    await expect(
      connector.authenticate(
        request({
          authorization: TOKEN,
          'x-webhook-signature': sign(body, privateKey),
        }),
        withToken,
      ),
    ).resolves.toEqual({ ok: true });
  });
  it('never puts the token in the rejection reason', async () => {
    const { connector } = setup();
    const result = await connector.authenticate(
      request({ authorization: `${TOKEN}x` }),
      withToken,
    );
    expect(JSON.stringify(result)).not.toContain('tok_');
  });
  it('generates the token, reveals it once and asks the client to put it in the Authorization header', () => {
    const { connector } = setup();
    expect(connector.manifest.credentialFields).toEqual([
      expect.objectContaining({
        key: 'webhookToken',
        secret: true,
        generate: true,
        revealOnce: true,
      }),
      expect.objectContaining({ key: 'appId', secret: true, optional: true }),
    ]);
    expect(connector.manifest.webhookInstructions.pt).toContain(
      'Authorization',
    );
    expect(connector.manifest.webhookInstructions.en).toContain(
      'Authorization',
    );
  });
});

describe('WooviConnector.parse', () => {
  const { connector } = setup();
  it('a completed charge is an operation with a stable delivery id', () => {
    const parsed = connector.parse(req(fixture('charge-completed.json')));
    expect(parsed).toEqual({
      kind: 'operation',
      deliveryId: 'OPENPIX:CHARGE_COMPLETED:pedido-123:tx-pix-1',
      externalType: 'OPENPIX:CHARGE_COMPLETED',
    });
    expect(connector.parse(req(fixture('charge-completed.json')))).toEqual(
      parsed,
    );
  });
  it('the paid-by-someone-else variant is also an operation', () => {
    const body = JSON.stringify({
      ...(JSON.parse(fixture('charge-completed.json')) as object),
      event: 'OPENPIX:CHARGE_COMPLETED_NOT_SAME_CUSTOMER_PAYER',
    });
    expect(connector.parse(req(body))).toMatchObject({ kind: 'operation' });
  });
  it.each([
    'OPENPIX:CHARGE_CREATED',
    'OPENPIX:CHARGE_EXPIRED',
    'OPENPIX:TRANSACTION_RECEIVED',
    'PIX_TRANSACTION_REFUND_RECEIVED_CONFIRMED',
    'PIX_TRANSACTION_REFUND_SENT_REJECTED',
  ])('%s is ignored', (event) => {
    expect(
      connector.parse(req(JSON.stringify({ event, pix: { value: 1 } }))),
    ).toEqual({ kind: 'ignored', externalType: event });
  });
  it('a body without an event is the transport test of the webhook registration', () => {
    expect(
      connector.parse(req(JSON.stringify({ evento: 'teste_webhook' }))),
    ).toEqual({ kind: 'test' });
    expect(connector.parse(req('{}'))).toEqual({ kind: 'test' });
  });
  it.each([
    'PIX_TRANSACTION_REFUND_SENT_CONFIRMED',
    'OPENPIX:CHARGE_COMPLETED',
    'PIX_AUTOMATIC_COBR_COMPLETED',
  ])('the registration test of %s is a test, not an operation', (event) => {
    const body = {
      ...(JSON.parse(fixture('webhook-test.json')) as object),
      event,
    };
    expect(connector.parse(req(JSON.stringify(body)))).toEqual({
      kind: 'test',
    });
  });
  it('the real registration test body is a test', () => {
    expect(connector.parse(req(fixture('webhook-test.json')))).toEqual({
      kind: 'test',
    });
  });
  it('a completed event without a charge is unreadable', () => {
    expect(() =>
      connector.parse(
        req(JSON.stringify({ event: 'OPENPIX:CHARGE_COMPLETED', pix: {} })),
      ),
    ).toThrow();
  });
  it('invalid JSON is unreadable', () => {
    expect(() => connector.parse(req('not json'))).toThrow();
  });
});

describe('WooviConnector.normalize', () => {
  const { connector } = setup();
  const delivery: OperationDelivery = {
    kind: 'operation',
    deliveryId: 'd',
    externalType: 'OPENPIX:CHARGE_COMPLETED',
  };
  const run = (body: string) =>
    connector.normalize({ connection, payload: body, delivery });

  it('maps the documented charge to the common operation', async () => {
    await expect(run(fixture('charge-completed.json'))).resolves.toEqual({
      operationKey: 'charge:pedido-123',
      commercialState: 'paid',
      externalRefs: {
        chargeCorrelationId: 'pedido-123',
        chargeTransactionId: 'tx-charge-1',
        pixTransactionId: 'tx-pix-1',
        pixEndToEndId: 'E00000000202610291500ABCDEFGH1234',
      },
      occurredAt: new Date('2026-10-29T15:00:00.000Z'),
      paidAt: new Date('2026-10-29T15:00:00.000Z'),
      currency: 'BRL',
      amountCents: 4990,
      discountCents: 0,
      customer: {
        name: 'Maria da Silva',
        email: 'maria@example.com',
        taxId: '52998224725',
        taxIdMasked: false,
      },
      items: [],
      description: 'Consultoria',
      sellerIssuesInvoice: true,
    });
  });
  it('uses the charge customer, never the Pix payer', async () => {
    const op = await run(fixture('charge-completed.json'));
    expect(op.customer?.name).toBe('Maria da Silva');
    expect(JSON.stringify(op)).not.toContain('Joao');
    expect(JSON.stringify(op)).not.toContain('11144477735');
  });
  it('uses the Pix payer when the charge customer has no document', async () => {
    const data = JSON.parse(fixture('charge-completed.json')) as {
      charge: { customer: { taxID?: unknown } };
    };
    delete data.charge.customer.taxID;
    const op = await run(JSON.stringify(data));
    expect(op.customer).toMatchObject({
      taxId: '11144477735',
      taxIdMasked: false,
    });
  });
  it('uses the Pix payer when the charge has no customer at all (fixture without customer)', async () => {
    const op = await run(fixture('charge-completed-no-customer.json'));
    expect(op.customer).toEqual({
      name: 'Joao Pagador',
      email: 'joao@example.com',
      taxId: '11144477735',
      taxIdMasked: false,
    });
  });
  it('keeps no customer when neither the charge nor the payer has a document', async () => {
    const data = JSON.parse(fixture('charge-completed-no-customer.json')) as {
      pix: { payer: { taxID?: unknown } };
    };
    delete data.pix.payer.taxID;
    expect((await run(JSON.stringify(data))).customer).toBeNull();
  });
  it('accepts a taxID that is a plain string', async () => {
    const data = JSON.parse(fixture('charge-completed.json')) as {
      charge: { customer: { taxID: unknown } };
    };
    data.charge.customer.taxID = '529.982.247-25';
    expect((await run(JSON.stringify(data))).customer?.taxId).toBe(
      '52998224725',
    );
  });
  it('keeps an alphanumeric CNPJ', async () => {
    const data = JSON.parse(fixture('charge-completed.json')) as {
      charge: { customer: { taxID: unknown } };
    };
    data.charge.customer.taxID = '12.ABC.345/01DE-35';
    expect((await run(JSON.stringify(data))).customer?.taxId).toBe(
      '12ABC34501DE35',
    );
  });
  it('a masked taxID is flagged and not kept', async () => {
    const data = JSON.parse(fixture('charge-completed.json')) as {
      charge: { customer: { taxID: unknown } };
    };
    data.charge.customer.taxID = '529.***.***-25';
    expect((await run(JSON.stringify(data))).customer).toMatchObject({
      taxId: null,
      taxIdMasked: true,
    });
  });
  it('no customer on the charge means no customer', async () => {
    const data = JSON.parse(fixture('charge-completed.json')) as {
      charge: { customer?: unknown };
    };
    delete data.charge.customer;
    delete (data as { pix?: { payer?: unknown } }).pix?.payer;
    expect((await run(JSON.stringify(data))).customer).toBeNull();
  });
  it('a customer without a taxID has taxId null and is not masked', async () => {
    const data = JSON.parse(fixture('charge-completed.json')) as {
      charge: { customer: { taxID?: unknown } };
    };
    delete data.charge.customer.taxID;
    delete (data as { pix?: { payer?: unknown } }).pix?.payer;
    expect((await run(JSON.stringify(data))).customer).toMatchObject({
      taxId: null,
      taxIdMasked: false,
    });
  });
  it.each([[49.9], ['4990'], [null], [undefined]])(
    'refuses a charge value that is not an integer number of cents (%s)',
    async (value) => {
      const data = JSON.parse(fixture('charge-completed.json')) as {
        charge: { value?: unknown };
      };
      data.charge.value = value;
      await expect(run(JSON.stringify(data))).rejects.toThrow(
        ConnectorDataError,
      );
    },
  );
  it('falls back to the charge update time when the payload has no pix time', async () => {
    const data = JSON.parse(fixture('charge-completed.json')) as {
      pix: { time?: unknown };
    };
    delete data.pix.time;
    expect((await run(JSON.stringify(data))).paidAt).toEqual(
      new Date('2026-10-29T15:00:05.000Z'),
    );
  });
});

describe('WooviConnector refunds', () => {
  const { connector } = setup();
  const delivery: OperationDelivery = {
    kind: 'operation',
    deliveryId: 'd',
    externalType: 'PIX_TRANSACTION_REFUND_SENT_CONFIRMED',
  };
  const normalize = (body: string) =>
    connector.normalize({ connection, payload: body, delivery });

  it('a confirmed refund sent to the customer is an operation with a stable delivery id', () => {
    const parsed = connector.parse(req(fixture('refund-sent-confirmed.json')));
    expect(parsed).toEqual({
      kind: 'operation',
      deliveryId:
        'PIX_TRANSACTION_REFUND_SENT_CONFIRMED:D00000000202610291600REFUND0001',
      externalType: 'PIX_TRANSACTION_REFUND_SENT_CONFIRMED',
    });
  });
  it('a partial refund is ignored: it does not undo the sale', () => {
    const body = JSON.parse(fixture('refund-sent-confirmed.json')) as {
      refundTransaction: { partial: boolean };
    };
    body.refundTransaction.partial = true;
    expect(connector.parse(req(JSON.stringify(body)))).toEqual({
      kind: 'ignored',
      externalType: 'PIX_TRANSACTION_REFUND_SENT_CONFIRMED',
    });
  });
  it('the refund points at the sale by the Pix end-to-end id of the original payment', async () => {
    const op = await normalize(fixture('refund-sent-confirmed.json'));
    expect(op).toMatchObject({
      commercialState: 'refunded',
      refersTo: {
        ref: 'pixEndToEndId',
        value: 'E00000000202610291500ABCDEFGH1234',
      },
      amountCents: 4990,
      currency: 'BRL',
      occurredAt: new Date('2026-10-29T16:00:00.000Z'),
    });
  });
  it('the older refund notice points at the sale by the charge correlation id', async () => {
    const body = fixture('refund-legacy.json');
    expect(connector.parse(req(body))).toMatchObject({
      kind: 'operation',
      externalType: 'OPENPIX:TRANSACTION_REFUND_RECEIVED',
    });
    expect(await normalize(body)).toMatchObject({
      commercialState: 'refunded',
      refersTo: { ref: 'chargeCorrelationId', value: 'pedido-123' },
    });
  });
  it('a partial older notice is ignored too', () => {
    const body = JSON.parse(fixture('refund-legacy.json')) as {
      pix: { partial: boolean };
    };
    body.pix.partial = true;
    expect(connector.parse(req(JSON.stringify(body)))).toMatchObject({
      kind: 'ignored',
    });
  });
  it('a refund notice that names no original payment is unreadable', () => {
    expect(() =>
      connector.parse(
        req(
          JSON.stringify({
            event: 'PIX_TRANSACTION_REFUND_SENT_CONFIRMED',
            refundTransaction: { value: 1 },
          }),
        ),
      ),
    ).toThrow(ConnectorDataError);
  });
});

describe('WooviConnector.normalize description', () => {
  const { connector } = setup();
  const delivery: OperationDelivery = {
    kind: 'operation',
    deliveryId: 'd',
    externalType: 'OPENPIX:CHARGE_COMPLETED',
  };
  const withComment = (comment: unknown) => {
    const body = JSON.parse(fixture('charge-completed.json')) as {
      charge: Record<string, unknown>;
    };
    body.charge.comment = comment;
    return connector.normalize({
      connection,
      payload: JSON.stringify(body),
      delivery,
    });
  };
  it('uses the charge comment as what was sold, trimmed', async () => {
    expect((await withComment('  Mentoria 1h  ')).description).toBe(
      'Mentoria 1h',
    );
  });
  it.each([[undefined], [''], ['   '], [42]])(
    'has no description when the comment is %s',
    async (comment) => {
      expect((await withComment(comment)).description).toBeNull();
    },
  );
});

describe('WooviConnector.validateConnection', () => {
  const { connector } = setup();
  it('needs no credential: the account id comes from the connection, stable and without exposing it', async () => {
    const first = await connector.validateConnection({}, 'live', {
      publicId: 'pub-1',
    });
    const again = await connector.validateConnection({}, 'test', {
      publicId: 'pub-1',
    });
    const other = await connector.validateConnection({}, 'live', {
      publicId: 'pub-2',
    });
    expect(first).toEqual(again);
    expect(first.externalAccountId).toMatch(/^woovi:[0-9a-f]{24}$/);
    expect(first.externalAccountId).not.toBe(other.externalAccountId);
    expect(first.externalAccountId).not.toContain('pub-1');
  });
});

describe('A paid Woovi sale from a company with a CNPJ and no e-mail', () => {
  const body = fixture('charge-completed-cnpj-no-email.json');
  const { connector } = setup();
  const delivery: OperationDelivery = {
    kind: 'operation',
    deliveryId: 'd',
    externalType: 'OPENPIX:CHARGE_COMPLETED',
  };

  it('reads the buyer name and the CNPJ given as an object', async () => {
    const op = await connector.normalize({
      connection,
      payload: body,
      delivery,
    });
    expect(op.customer).toEqual({
      name: 'EMPRESA EXEMPLO SOCIEDADE INDIVIDUAL DE ADVOCACIA',
      email: null,
      taxId: '11222333000181',
      taxIdMasked: false,
    });
  });

  it('still becomes an invoice, just without the e-mail, when the connection sends e-mail', async () => {
    const op = await connector.normalize({
      connection,
      payload: body,
      delivery,
    });
    const plan = planEmission({
      tenantId: 't',
      provider: 'woovi',
      connection: {
        id: 'c',
        companyId: 'co',
        state: 'active',
        activeFrom: null,
        environment: 'live',
        externalAccountId: 'woovi:abc',
      },
      operation: { snapshot: op, commercialState: op.commercialState },
      now: new Date(),
      rules: [
        {
          id: 'r',
          tenantId: 't',
          connectionId: 'c',
          externalProductId: null,
          service: {},
          sendEmail: true,
          allowAnonymousCustomer: false,
          cancelOnRefund: false,
          issueAfterDays: 0,
        },
      ],
    });
    expect(plan.kind).toBe('issue');
    if (plan.kind === 'issue') {
      expect(plan.request.email).toBe(false);
      expect(plan.request.amount).toBe(9.9);
    }
  });
});

describe('WooviConnector Pix Automático installments', () => {
  const { connector } = setup();
  const file = 'pix-automatic-cobr-completed.json';
  const delivery: OperationDelivery = {
    kind: 'operation',
    deliveryId: 'd',
    externalType: 'PIX_AUTOMATIC_COBR_COMPLETED',
  };
  const normalize = (body: string) =>
    connector.normalize({ connection, payload: body, delivery });
  const plan = (op: Awaited<ReturnType<typeof normalize>>) =>
    planEmission({
      tenantId: 't',
      provider: 'woovi',
      connection: {
        id: 'c',
        companyId: 'co',
        state: 'active',
        activeFrom: null,
        environment: 'live',
        externalAccountId: 'woovi:abc',
      },
      operation: { snapshot: op, commercialState: op.commercialState },
      now: new Date(),
      rules: [
        {
          id: 'r',
          tenantId: 't',
          connectionId: 'c',
          externalProductId: null,
          service: {},
          sendEmail: false,
          allowAnonymousCustomer: false,
          cancelOnRefund: true,
          issueAfterDays: 0,
        },
      ],
    });

  it('a paid installment is an operation with a stable id, so a redelivery is the same delivery', () => {
    const parsed = connector.parse(req(fixture(file)));
    expect(parsed).toEqual({
      kind: 'operation',
      deliveryId:
        'PIX_AUTOMATIC_COBR_COMPLETED:UGl4QXV0b21hdGljQ29icjppbnN0LTE=',
      externalType: 'PIX_AUTOMATIC_COBR_COMPLETED',
    });
    expect(connector.parse(req(fixture(file)))).toEqual(parsed);
  });

  it('each installment has its own operation key (one installment, one invoice)', async () => {
    const next = JSON.parse(fixture(file)) as { globalID: string };
    next.globalID = 'another-installment';
    const first = await normalize(fixture(file));
    const second = await normalize(JSON.stringify(next));
    expect(first.operationKey).not.toBe(second.operationKey);
    expect((await normalize(fixture(file))).operationKey).toBe(
      first.operationKey,
    );
  });

  it('falls back to the cobr identifier when the payload has no globalID', () => {
    const body = JSON.parse(fixture(file)) as Record<string, unknown>;
    delete body.globalID;
    expect(connector.parse(req(JSON.stringify(body)))).toMatchObject({
      deliveryId: 'PIX_AUTOMATIC_COBR_COMPLETED:cobr-identifier-1',
    });
  });

  it('an installment with no identifier is unreadable', () => {
    expect(() =>
      connector.parse(
        req(
          JSON.stringify({ event: 'PIX_AUTOMATIC_COBR_COMPLETED', value: 1 }),
        ),
      ),
    ).toThrow(ConnectorDataError);
  });

  it('maps value, date and references; the payload names no payer, so no customer is invented', async () => {
    await expect(normalize(fixture(file))).resolves.toMatchObject({
      operationKey: 'installment:UGl4QXV0b21hdGljQ29icjppbnN0LTE=',
      commercialState: 'paid',
      amountCents: 5990,
      currency: 'BRL',
      paidAt: new Date('2026-11-29T12:00:00.000Z'),
      customer: null,
      externalRefs: {
        installmentId: 'UGl4QXV0b21hdGljQ29icjppbnN0LTE=',
        subscriptionId: 'UGF5bWVudFN1YnNjcmlwdGlvbjpzdWItMQ==',
        pixEndToEndId: 'E00000000202611291200INSTALLMENT01',
      },
    });
  });

  it('reads the installment nested under `installment`', async () => {
    const op = await normalize(
      JSON.stringify({
        event: 'PIX_AUTOMATIC_COBR_COMPLETED',
        installment: { globalID: 'inst-9', value: 1500 },
        cobr: { endToEndId: 'E1' },
      }),
    );
    expect(op).toMatchObject({
      operationKey: 'installment:inst-9',
      amountCents: 1500,
    });
  });

  it('a value that is not whole cents is unreadable', async () => {
    const body = JSON.parse(fixture(file)) as { value: unknown };
    body.value = '59,90';
    await expect(normalize(JSON.stringify(body))).rejects.toThrow(
      ConnectorDataError,
    );
  });

  it('with the buyer data it issues; without CPF/CNPJ it goes to the pending path', async () => {
    expect(plan(await normalize(fixture(file)))).toMatchObject({
      kind: 'needs_attention',
    });
    const body = JSON.parse(fixture(file)) as Record<string, unknown>;
    body.customer = {
      name: 'Joao Pagador',
      email: 'joao@example.com',
      taxID: { taxID: '11144477735', type: 'BR:CPF' },
    };
    const full = plan(await normalize(JSON.stringify(body)));
    expect(full.kind).toBe('issue');
    if (full.kind === 'issue') expect(full.request.amount).toBe(59.9);
  });

  it('the refund of the installment finds the sale through the Pix end-to-end id', async () => {
    const sale = await normalize(fixture(file));
    const refund = JSON.parse(fixture('refund-sent-confirmed.json')) as {
      originalTransaction: { endToEndId: string };
    };
    refund.originalTransaction.endToEndId =
      'E00000000202611291200INSTALLMENT01';
    const op = await connector.normalize({
      connection,
      payload: JSON.stringify(refund),
      delivery: {
        ...delivery,
        externalType: 'PIX_TRANSACTION_REFUND_SENT_CONFIRMED',
      },
    });
    expect(op.refersTo).toEqual({
      ref: 'pixEndToEndId',
      value: sale.externalRefs.pixEndToEndId,
    });
  });

  it.each([
    'PIX_AUTOMATIC_COBR_CREATED',
    'PIX_AUTOMATIC_COBR_APPROVED',
    'PIX_AUTOMATIC_COBR_REJECTED',
    'PIX_AUTOMATIC_APPROVED',
    'PIX_AUTOMATIC_REJECTED',
  ])('%s stays ignored', (event) => {
    expect(connector.parse(req(JSON.stringify({ event, value: 1 })))).toEqual({
      kind: 'ignored',
      externalType: event,
    });
  });

  it('the setup instructions list the installment event in both languages', () => {
    for (const lang of ['pt', 'en'] as const)
      expect(connector.manifest.webhookInstructions[lang]).toContain(
        'PIX_AUTOMATIC_COBR_COMPLETED',
      );
  });
});

describe('WooviConnector reading the payer of a Pix Automático installment', () => {
  const file = 'pix-automatic-cobr-completed.json';
  const delivery: OperationDelivery = {
    kind: 'operation',
    deliveryId: 'd',
    externalType: 'PIX_AUTOMATIC_COBR_COMPLETED',
  };
  const withKey = (appId?: string): ConnectionView => ({
    ...connection,
    credentials: appId ? { appId } : {},
  });
  function build(answer: jest.Mock) {
    const client = {
      getPayerByEndToEndId: answer,
    } as unknown as WooviClient;
    const keys = {
      getKeys: jest.fn().mockResolvedValue([]),
    } as unknown as WooviPublicKeyProvider;
    return new WooviConnector(keys, client);
  }
  const run = (
    connector: WooviConnector,
    conn: ConnectionView,
    body = fixture(file),
  ) => connector.normalize({ connection: conn, payload: body, delivery });
  const payer = {
    name: 'Cliente Exemplo da Assinatura',
    email: 'cliente.exemplo@example.test',
    taxId: '52998224725',
  };

  it('has an optional secret AppID credential, apart from the generated webhook token', () => {
    const fields = build(jest.fn()).manifest.credentialFields;
    expect(fields.find((f) => f.key === 'appId')).toMatchObject({
      secret: true,
      optional: true,
    });
    expect(fields.find((f) => f.key === 'webhookToken')).toMatchObject({
      generate: true,
    });
  });

  it('with the AppID, the payer of that Pix becomes the customer of the sale', async () => {
    const answer = jest.fn().mockResolvedValue(payer);
    const op = await run(build(answer), withKey('app-id-1'));
    expect(answer).toHaveBeenCalledWith(
      'app-id-1',
      'test',
      'E00000000202611291200INSTALLMENT01',
    );
    expect(op.customer).toEqual({ ...payer, taxIdMasked: false });
    // The subscription reference is untouched, so the memory still keys on it.
    expect(op.externalRefs.subscriptionId).toBeDefined();
  });

  it('without an AppID (or a blank one) nothing is asked and the sale is as the notice made it', async () => {
    const answer = jest.fn().mockResolvedValue(payer);
    for (const conn of [withKey(), withKey('   ')]) {
      const op = await run(build(answer), conn);
      expect(op.customer).toBeNull();
    }
    expect(answer).not.toHaveBeenCalled();
  });

  it.each([
    ['a refused AppID (401)', new ConnectorAuthError('refused')],
    ['a timeout', new ConnectorTransientError('timeout')],
    ['an unexpected failure', new Error('boom')],
  ])('%s never breaks the sale', async (_name, failure) => {
    const op = await run(
      build(jest.fn().mockRejectedValue(failure)),
      withKey('app-id-1'),
    );
    expect(op.customer).toBeNull();
    expect(op.operationKey).toMatch(/^installment:/);
  });

  it('a payer without a document, an unknown Pix or an invalid document leave the sale as it was', async () => {
    for (const answer of [
      null,
      { ...payer, taxId: null },
      { ...payer, taxId: '12345678900' },
    ]) {
      const op = await run(
        build(jest.fn().mockResolvedValue(answer)),
        withKey('app-id-1'),
      );
      expect(op.customer).toBeNull();
    }
  });

  it('a notice without the Pix end to end id asks nothing', async () => {
    const body = JSON.parse(fixture(file)) as { cobr: { endToEndId?: string } };
    delete body.cobr.endToEndId;
    const answer = jest.fn().mockResolvedValue(payer);
    const op = await run(
      build(answer),
      withKey('app-id-1'),
      JSON.stringify(body),
    );
    expect(answer).not.toHaveBeenCalled();
    expect(op.customer).toBeNull();
  });

  it('only installments look the payer up: a paid charge or a refund never does', async () => {
    const answer = jest.fn().mockResolvedValue(payer);
    const connector = build(answer);
    for (const name of [
      'charge-completed-no-customer.json',
      'refund-sent-confirmed.json',
    ])
      await run(connector, withKey('app-id-1'), fixture(name));
    expect(answer).not.toHaveBeenCalled();
  });
});
