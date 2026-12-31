import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type {
  Connector,
  NormalizedOperation,
  OperationDelivery,
} from '../domain/connector';
import { parseSnapshot } from '../domain/integration-operation';
import { EduzzConnector } from './eduzz/eduzz.connector';
import { HotmartConnector } from './hotmart/hotmart.connector';
import { KiwifyConnector } from './kiwify/kiwify.connector';
import { MonetizzeConnector } from './monetizze/monetizze.connector';
import { PagarmeConnector } from './pagarme/pagarme.connector';
import { PushinPayConnector } from './pushinpay/pushinpay.connector';
import { WooviPublicKeyProvider } from './woovi/woovi-public-key.provider';
import { WooviConnector } from './woovi/woovi.connector';

/**
 * What each platform's sale keeps about the product and the delivery. Asaas and Mercado Pago are
 * covered in their own specs; AbacatePay and Stripe send none of it in what the repository shows.
 */
const delivery: OperationDelivery = {
  kind: 'operation',
  deliveryId: 'd',
  externalType: 'x',
};

const read = (provider: string, file: string) =>
  readFileSync(join(__dirname, provider, '__fixtures__', file), 'utf8');

const normalize = (connector: Connector, payload: string) =>
  connector.normalize({
    connection: {
      publicId: 'pub',
      environment: 'live',
      externalAccountId: 'acc',
      credentials: {},
    },
    payload,
    delivery,
  });

const productData = ({
  items,
  freightCents,
  deliveryAddress,
}: NormalizedOperation) => ({
  items: items.map(({ unitPriceCents, discountCents, sku }) => ({
    unitPriceCents,
    discountCents,
    sku,
  })),
  freightCents,
  deliveryAddress,
});

describe('product and delivery data of a platform sale', () => {
  it('Pagar.me: unit price, shipping amount and shipping address', async () => {
    const op = await normalize(
      new PagarmeConnector(),
      read('pagarme', 'order-paid.json'),
    );

    expect(productData(op)).toEqual({
      items: [{ unitPriceCents: 10166 }],
      freightCents: 2190,
      // A foreign zip (5 digits) is not a CEP.
      deliveryAddress: {
        source: 'shipping',
        street: '10880, Malibu Point, Malibu Central',
        city: 'Malibu',
        state: 'CA',
        country: 'US',
      },
    });
    // Unit price x quantity plus shipping is the order amount.
    expect(10166 * op.items[0].quantity + 2190).toBe(op.amountCents);
  });

  it('Pagar.me without shipping: the buyer address, marked as such, and no freight', async () => {
    const op = await normalize(
      new PagarmeConnector(),
      read('pagarme', 'order-paid-cnpj.json'),
    );

    expect(op).not.toHaveProperty('freightCents');
    expect(op.deliveryAddress).toEqual({
      source: 'customer',
      street: 'Rua Exemplo, 100',
      complement: 'Sala 2',
      zip: '01310100',
      city: 'São Paulo',
      state: 'SP',
      country: 'BR',
    });
  });

  it('Eduzz: price, coupon and SKU of each item, and the buyer address by field', async () => {
    const op = await normalize(
      new EduzzConnector(),
      read('eduzz', 'invoice-paid.json'),
    );

    expect(productData(op)).toEqual({
      items: [
        { unitPriceCents: 15075, discountCents: 200, sku: 'skuReference' },
        { unitPriceCents: 15075, discountCents: 100, sku: 'skuReference' },
      ],
      freightCents: undefined,
      // The example's state is free text ("Estado"), not a UF.
      deliveryAddress: {
        source: 'customer',
        street: 'Rua avenida',
        number: '123',
        complement: 'Complemento',
        district: 'Bairro',
        zip: '12345123',
        city: 'Cidade',
        country: 'Brasil',
      },
    });
  });

  it.each(['sale-approved.json', 'sale-approved.form'])(
    'Monetizze (%s): the buyer address by field, with the zip its leading zero back',
    async (file) => {
      const op = await normalize(
        new MonetizzeConnector(),
        read('monetizze', file),
      );

      expect(productData(op)).toEqual({
        items: [{}],
        freightCents: undefined,
        deliveryAddress: {
          source: 'customer',
          street: 'Avenida Exemplo',
          number: '100',
          complement: 'Sala 2',
          district: 'Centro',
          zip: '01310100',
          city: 'Sao Paulo',
          state: 'SP',
          country: 'Brasil',
        },
      });
    },
  );

  it.each([
    ['Hotmart', new HotmartConnector(), 'hotmart', 'purchase-approved.json'],
    ['Kiwify', new KiwifyConnector(), 'kiwify', 'order-approved.json'],
    ['PushinPay', new PushinPayConnector(), 'pushinpay', 'pix-paid.json'],
    [
      'Woovi',
      new WooviConnector(new WooviPublicKeyProvider()),
      'woovi',
      'charge-completed.json',
    ],
  ])(
    '%s: nothing is made up where the platform sends nothing',
    async (_name, connector, provider, file) => {
      const op = await normalize(connector, read(provider, file));

      expect(op).not.toHaveProperty('freightCents');
      expect(op).not.toHaveProperty('deliveryAddress');
      for (const item of op.items) {
        expect(item).not.toHaveProperty('unitPriceCents');
        expect(item).not.toHaveProperty('discountCents');
        expect(item).not.toHaveProperty('sku');
      }
    },
  );
});

describe('a sale saved before these fields existed', () => {
  it('is still read from its jsonb snapshot', () => {
    const snapshot = parseSnapshot({
      operationKey: 'charge:abc',
      commercialState: 'paid',
      externalRefs: {},
      occurredAt: '2026-11-01T12:00:00.000Z',
      paidAt: '2026-11-01T12:00:00.000Z',
      currency: 'BRL',
      amountCents: 4990,
      discountCents: 0,
      customer: null,
      items: [{ externalProductId: 'p', description: null, quantity: 1 }],
      sellerIssuesInvoice: true,
    });

    expect(snapshot.paidAt).toEqual(new Date('2026-11-01T12:00:00.000Z'));
    expect(productData(snapshot)).toEqual({
      items: [{}],
      freightCents: undefined,
      deliveryAddress: undefined,
    });
  });
});
