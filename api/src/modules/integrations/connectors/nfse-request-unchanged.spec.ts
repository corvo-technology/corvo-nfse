import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { planEmission } from '../domain/emission-planner';
import type { Connector, OperationDelivery } from '../domain/connector';
import type { IntegrationRule } from '../domain/integration-rule';
import { AbacatePayClient } from './abacatepay/abacatepay.client';
import { AbacatePayConnector } from './abacatepay/abacatepay.connector';
import { AsaasClient } from './asaas/asaas.client';
import { AsaasConnector } from './asaas/asaas.connector';
import { EduzzConnector } from './eduzz/eduzz.connector';
import { HotmartConnector } from './hotmart/hotmart.connector';
import { KiwifyConnector } from './kiwify/kiwify.connector';
import { MercadoPagoClient } from './mercadopago/mercadopago.client';
import { MercadoPagoConnector } from './mercadopago/mercadopago.connector';
import { MonetizzeConnector } from './monetizze/monetizze.connector';
import { PagarmeConnector } from './pagarme/pagarme.connector';
import { PushinPayConnector } from './pushinpay/pushinpay.connector';
import { StripeClient } from './stripe/stripe.client';
import { StripeConnector } from './stripe/stripe.connector';
import { WooviPublicKeyProvider } from './woovi/woovi-public-key.provider';
import { WooviConnector } from './woovi/woovi.connector';
import expected from './nfse-request-unchanged.expected.json';

/**
 * The service invoice of a sale must not change when the sale keeps more data about the product
 * and the delivery. The expected requests and hashes were generated from the code before those
 * fields existed: never regenerate them to make this test pass.
 */
const read = (provider: string, file: string) =>
  readFileSync(join(__dirname, provider, '__fixtures__', file), 'utf8');

const json = (body: unknown) =>
  Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));

const asaasFetch: typeof fetch = () =>
  json(JSON.parse(read('asaas', 'customer.json')));

const stripeFetch = ((path: string) => {
  if (path.includes('/customers/'))
    return json({
      name: 'Maria da Silva',
      email: 'maria@example.com',
      tax_ids: { data: [{ type: 'br_cpf', value: '52998224725' }] },
    });
  return json({
    data: [
      {
        line_items: {
          data: [{ description: 'Curso de Excel', quantity: 1 }],
        },
      },
    ],
  });
}) as typeof fetch;

const abacateFetch: typeof fetch = () =>
  json({ data: { name: 'Consultoria', taxId: '52998224725' } });

const mercadoPago = (file: string) =>
  new MercadoPagoConnector(
    new MercadoPagoClient(() =>
      json(JSON.parse(read('mercadopago', `${file}.json`))),
    ),
  );

const woovi = () => new WooviConnector(new WooviPublicKeyProvider());

interface Case {
  provider: string;
  connector: Connector;
  payload: string;
  /** What the case is called in the expected file. */
  name: string;
}

const file = (
  provider: string,
  connector: Connector,
  fileName: string,
): Case => ({
  provider,
  connector,
  payload: read(provider, fileName),
  name: `${provider}/${fileName}`,
});

const eduzzWithState = (): Case => {
  const body = JSON.parse(read('eduzz', 'invoice-paid.json')) as {
    data: { buyer: { address: { state: string } } };
  };
  body.data.buyer.address.state = 'SP';
  return {
    provider: 'eduzz',
    connector: new EduzzConnector(),
    payload: JSON.stringify(body),
    name: 'eduzz/invoice-paid with a real UF',
  };
};

const CASES: Case[] = [
  file(
    'abacatepay',
    new AbacatePayConnector(undefined, new AbacatePayClient(abacateFetch)),
    'checkout-completed.json',
  ),
  file(
    'abacatepay',
    new AbacatePayConnector(undefined, new AbacatePayClient(abacateFetch)),
    'transparent-completed.json',
  ),
  file(
    'asaas',
    new AsaasConnector(new AsaasClient(asaasFetch)),
    'payment-received.json',
  ),
  file(
    'asaas',
    new AsaasConnector(new AsaasClient(asaasFetch)),
    'payment-confirmed-installment.json',
  ),
  file('eduzz', new EduzzConnector(), 'invoice-paid.json'),
  eduzzWithState(),
  file('hotmart', new HotmartConnector(), 'purchase-approved.json'),
  file('kiwify', new KiwifyConnector(), 'order-approved.json'),
  file('kiwify', new KiwifyConnector(), 'subscription-order-approved.json'),
  file('mercadopago', mercadoPago('payment-approved'), 'payment-approved.json'),
  file('monetizze', new MonetizzeConnector(), 'sale-approved.json'),
  file('monetizze', new MonetizzeConnector(), 'sale-approved.form'),
  file('pagarme', new PagarmeConnector(), 'order-paid.json'),
  file('pagarme', new PagarmeConnector(), 'order-paid-cnpj.json'),
  file('pagarme', new PagarmeConnector(), 'order-paid-two-charges.json'),
  file('pushinpay', new PushinPayConnector(), 'pix-paid.json'),
  file(
    'pushinpay',
    new PushinPayConnector(),
    'recurring-installment-paid.json',
  ),
  file(
    'stripe',
    new StripeConnector(new StripeClient(stripeFetch)),
    'charge-succeeded.json',
  ),
  file('woovi', woovi(), 'charge-completed.json'),
  file('woovi', woovi(), 'pix-automatic-cobr-completed.json'),
];

/** Mercado Pago only names the payment in the notice: the payment itself comes from its API. */
const noticeOf = ({ provider, payload }: Case) =>
  provider === 'mercadopago'
    ? read('mercadopago', 'notification-payment-created.json')
    : payload;

const rule: IntegrationRule = {
  id: 'rule',
  tenantId: 'tenant',
  connectionId: 'connection',
  externalProductId: null,
  service: { code: '01.07.01' },
  sendEmail: true,
  allowAnonymousCustomer: true,
  cancelOnRefund: false,
  issueAfterDays: 0,
};

const delivery: OperationDelivery = {
  kind: 'operation',
  deliveryId: 'delivery',
  externalType: 'type',
};

async function planOf(testCase: Case) {
  const operation = await testCase.connector.normalize({
    connection: {
      publicId: 'public',
      environment: 'live',
      // The collector of the Mercado Pago fixtures.
      externalAccountId: '44444',
      credentials: {
        apiKey: 'rk_fake',
        access_token: 'fake',
        accessToken: 'fake',
      },
    },
    payload: noticeOf(testCase),
    delivery,
  });
  const plan = planEmission({
    tenantId: 'tenant',
    provider: testCase.provider,
    connection: {
      id: 'connection',
      companyId: 'company',
      state: 'active',
      activeFrom: null,
      environment: 'live',
      externalAccountId: '44444',
    },
    operation: {
      snapshot: operation,
      commercialState: operation.commercialState,
    },
    rules: [rule],
    now: new Date(),
  });
  if (plan.kind !== 'issue') throw new Error(`${testCase.name}: ${plan.kind}`);
  return { request: plan.request, requestHash: plan.requestHash };
}

describe('the service invoice request of a platform sale', () => {
  // Sales without a time of their own (PushinPay) are dated by the clock.
  beforeAll(() => {
    jest.useFakeTimers({ now: new Date('2026-12-01T15:00:00Z') });
  });
  afterAll(() => {
    jest.useRealTimers();
  });

  it.each(CASES)('is unchanged for $name', async (testCase) => {
    const plan = await planOf(testCase);

    expect(plan).toEqual((expected as Record<string, unknown>)[testCase.name]);
  });

  it('covers the eleven connectors', () => {
    expect(new Set(CASES.map((c) => c.provider)).size).toBe(11);
  });
});
