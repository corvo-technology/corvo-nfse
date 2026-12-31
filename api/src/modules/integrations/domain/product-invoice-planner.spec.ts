import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { municipalityByName } from '@/modules/invoice/infra/danfse/danfse-municipalities';
import { NfeRequestDto } from '@/modules/nfe/http/nfe.dto';
import { validateDto } from '@/shared/http/validate-dto';
import { EduzzConnector } from '../connectors/eduzz/eduzz.connector';
import { MonetizzeConnector } from '../connectors/monetizze/monetizze.connector';
import { PagarmeConnector } from '../connectors/pagarme/pagarme.connector';
import type {
  Connector,
  NormalizedOperation,
  OperationDelivery,
} from './connector';
import {
  draftProductSale,
  planProductInvoice,
  type ProductPlanInput,
} from './product-invoice-planner';
import type { CatalogProduct } from './product-link';

const product: CatalogProduct = {
  id: 'p1',
  description: 'Caneca esmaltada',
  code: 'CAN-01',
  gtin: null,
  ncm: '69120000',
  cest: null,
  cfop: '5102',
  cfopInterstate: '6108',
  unit: 'UN',
  csosn: null,
  origin: null,
};

const sale = (
  over: Partial<NormalizedOperation> = {},
): NormalizedOperation => ({
  operationKey: 'pagarme:or_1',
  commercialState: 'paid',
  externalRefs: {},
  occurredAt: new Date('2026-12-30T12:00:00Z'),
  paidAt: new Date('2026-12-30T12:00:00Z'),
  currency: 'BRL',
  amountCents: 9270,
  discountCents: 0,
  freightCents: 1290,
  customer: {
    name: 'Marina Exemplo',
    email: 'marina@example.com',
    taxId: '52998224725',
    taxIdMasked: false,
  },
  items: [
    {
      externalProductId: 'CAN-01',
      description: 'Caneca Esmaltada Branca',
      quantity: 2,
      unitPriceCents: 3990,
    },
  ],
  deliveryAddress: {
    source: 'shipping',
    street: 'Rua das Flores',
    number: '10',
    district: 'Centro',
    zip: '01001000',
    city: 'Sao Paulo',
    state: 'SP',
    country: 'BR',
  },
  sellerIssuesInvoice: true,
  ...over,
});

function input(
  snapshot: NormalizedOperation,
  over: Partial<ProductPlanInput> = {},
): ProductPlanInput {
  return {
    tenantId: 't1',
    provider: 'pagarme',
    connection: {
      id: 'c1',
      companyId: '00000000-0000-4000-8000-000000000001',
      state: 'active',
      activeFrom: null,
      environment: 'test',
      externalAccountId: 'acc',
    },
    operation: { snapshot, commercialState: snapshot.commercialState },
    rules: [],
    links: [],
    products: [product],
    municipalityByName,
    companyUf: 'SP',
    savedCustomer: null,
    intermediary: null,
    ...over,
  };
}

const reason = (
  snapshot: NormalizedOperation,
  over: Partial<ProductPlanInput> = {},
) => {
  const plan = planProductInvoice(input(snapshot, over));
  return plan.kind === 'issue' ? 'issue' : plan.reason;
};

const issued = (
  snapshot: NormalizedOperation,
  over: Partial<ProductPlanInput> = {},
) => {
  const plan = planProductInvoice(input(snapshot, over));
  if (plan.kind !== 'issue') throw new Error(plan.reason);
  return plan;
};

const address = sale().deliveryAddress!;
const buyer = sale().customer!;

describe('planProductInvoice', () => {
  it('builds a request the NF-e API accepts, with the values of the sale', async () => {
    const plan = issued(sale({ paymentMethod: 'pix' }));
    expect(plan.request).toEqual({
      companyId: '00000000-0000-4000-8000-000000000001',
      indPres: 2,
      recipient: {
        taxId: '52998224725',
        name: 'Marina Exemplo',
        indIeDest: 9,
        email: 'marina@example.com',
        address: {
          street: 'Rua das Flores',
          number: '10',
          district: 'Centro',
          zip: '01001000',
          cityCode: '3550308',
          city: 'São Paulo',
          state: 'SP',
        },
      },
      items: [
        {
          code: 'CAN-01',
          description: 'Caneca esmaltada',
          ncm: '69120000',
          cfop: '5102',
          unit: 'UN',
          quantity: 2,
          unitPrice: 39.9,
          freight: 12.9,
        },
      ],
      payments: [{ tPag: '17', amount: 92.7 }],
      externalId: 'pagarme:or_1',
      sendEmail: true,
    });
    await expect(
      validateDto(NfeRequestDto, plan.request),
    ).resolves.toBeTruthy();
    expect(plan.idempotencyKey).toMatch(/^integ_[0-9a-f]{64}$/);
  });

  it('says the payment method is unknown instead of inventing one', () => {
    expect(issued(sale()).request.payments).toEqual([
      {
        tPag: '99',
        amount: 92.7,
        description: 'Pago na plataforma de vendas (meio nao informado)',
      },
    ]);
  });

  it('names the marketplace chosen for the connection as intermediary', () => {
    const plan = issued(sale(), {
      intermediary: { cnpj: '11222333000181', storeId: 'loja-1' },
    });
    expect(plan.request.intermediary).toEqual({
      cnpj: '11222333000181',
      id: 'loja-1',
    });
  });

  it('takes the CFOP of another state from the product', () => {
    const rj = sale({
      deliveryAddress: { ...address, city: 'Niterói', state: 'RJ' },
    });
    expect(issued(rj).request.items[0].cfop).toBe('6108');
    expect(
      reason(rj, { products: [{ ...product, cfopInterstate: null }] }),
    ).toBe('product_data_missing');
  });

  it.each([
    ['refunded', sale({ commercialState: 'refunded' }), {}],
    [
      'customer_tax_id_missing',
      sale({ customer: { ...buyer, taxId: null } }),
      {},
    ],
    [
      'recipient_name_missing',
      sale({ customer: { ...buyer, name: null } }),
      {},
    ],
    [
      'recipient_ie_missing',
      sale({ customer: { ...buyer, taxId: '11222333000181' } }),
      {},
    ],
    ['recipient_address_missing', sale({ deliveryAddress: undefined }), {}],
    [
      'recipient_address_missing',
      sale({ deliveryAddress: { ...address, number: undefined } }),
      {},
    ],
    [
      'recipient_address_missing',
      sale({ deliveryAddress: { ...address, city: 'Sampa' } }),
      {},
    ],
    [
      'recipient_address_missing',
      sale({ deliveryAddress: { ...address, country: 'US' } }),
      {},
    ],
    ['product_link_missing', sale(), { products: [] }],
    [
      'product_link_missing',
      sale(),
      { products: [product, { ...product, id: 'p2', code: 'can-01' }] },
    ],
    ['product_data_missing', sale(), { products: [{ ...product, ncm: null }] }],
    ['amount_mismatch', sale({ amountCents: 9000 }), {}],
    ['company_not_ready', sale(), { companyUf: null }],
  ])('%s holds the sale', (expected, snapshot, over) => {
    expect(reason(snapshot, over)).toBe(expected);
  });

  it('a company buyer uses what the saved customer says, never a presumed indicator', () => {
    const company = sale({
      customer: { ...buyer, taxId: '11222333000181' },
    });
    const plan = issued(company, {
      savedCustomer: {
        name: 'Loja Exemplo LTDA',
        email: null,
        indIeDest: 1,
        stateRegistration: '110042490114',
      },
    });
    expect(plan.request.recipient).toMatchObject({
      indIeDest: 1,
      stateRegistration: '110042490114',
    });
  });

  it('issues a difference only for the values the client accepted', () => {
    const accepted = { totalCents: 9270, paidCents: 9000 };
    const snapshot = sale({
      amountCents: 9000,
      productOverride: { acceptedDifference: accepted },
    });
    expect(reason(snapshot)).toBe('issue');
    expect(
      reason({
        ...snapshot,
        productOverride: { acceptedDifference: accepted, freightCents: 0 },
      }),
    ).toBe('amount_mismatch');
  });

  it('spreads discount, freight and other charges over the items to the cent', () => {
    const two = sale({
      amountCents: 1000,
      freightCents: 100,
      items: [
        {
          externalProductId: 'CAN-01',
          description: 'a',
          quantity: 1,
          unitPriceCents: 333,
        },
        {
          externalProductId: 'CAN-01',
          description: 'b',
          quantity: 1,
          unitPriceCents: 667,
        },
      ],
      productOverride: { discountCents: 101, otherCents: 1 },
    });
    const draft = draftProductSale(two, input(two));
    const total = (pick: (i: (typeof draft.items)[number]) => number) =>
      draft.items.reduce((sum, item) => sum + pick(item), 0);
    expect(total((i) => i.discountCents)).toBe(101);
    expect(total((i) => i.freightCents)).toBe(100);
    expect(total((i) => i.otherCents)).toBe(1);
    expect(draft.totalCents).toBe(1000);
    expect(reason(two)).toBe('issue');
  });
});

const fixture = (path: string) =>
  readFileSync(join(__dirname, '../connectors', path), 'utf8');

const normalize = (
  connector: Connector,
  payload: string,
  credentials: Record<string, string> = {},
) =>
  connector.normalize({
    connection: {
      publicId: 'p',
      environment: 'test',
      externalAccountId: 'a',
      credentials,
    },
    payload,
    delivery: connector.parse({
      rawBody: Buffer.from(payload),
      headers: {},
      query: {},
    }) as OperationDelivery,
  });

describe('what the three platforms give the product invoice', () => {
  it('Pagar.me: the payment method; number and district stay in one line and wait', async () => {
    const snapshot = await normalize(
      new PagarmeConnector(),
      fixture('pagarme/__fixtures__/order-paid.json'),
    );
    expect(snapshot.paymentMethod).toBe('credit_card');
    expect(snapshot.deliveryAddress?.number).toBeUndefined();
    expect(snapshot.deliveryAddress?.district).toBeUndefined();
  });

  it('Monetizze: the units and the value the buyer paid, whatever the service invoice uses', async () => {
    const body = JSON.parse(
      fixture('monetizze/__fixtures__/sale-approved.json'),
    ) as { venda: Record<string, unknown> };
    body.venda.quantidade = 3;
    body.venda.valor = '100.00';
    const snapshot = await normalize(
      new MonetizzeConnector(),
      JSON.stringify(body),
      { invoiceValue: 'mine' },
    );
    expect(snapshot).toMatchObject({
      amountCents: 7240,
      paidCents: 10000,
      paymentMethod: 'credit_card',
      items: [{ quantity: 1, soldQuantity: 3 }],
    });
    const draft = draftProductSale(snapshot, input(snapshot));
    expect(draft.totalCents).toBe(10000);
    expect(draft.paidCents).toBe(10000);
    expect(draft.items[0]).toMatchObject({
      quantity: 3,
      unitPrice: 33.3333333333,
    });
  });

  it('Eduzz: the coupon goes on the note only when that is what makes it add up', async () => {
    const snapshot = await normalize(
      new EduzzConnector(),
      fixture('eduzz/__fixtures__/invoice-paid.json'),
    );
    expect(snapshot.paymentMethod).toBe('credit_card');
    const draft = (amountCents: number) => {
      const changed = { ...snapshot, amountCents };
      return draftProductSale(changed, input(changed));
    };
    // The prices already add up to what was paid: the coupon is not taken off again.
    expect(draft(30150)).toMatchObject({
      discountCents: 0,
      differenceCents: 0,
    });
    expect(draft(29850)).toMatchObject({
      discountCents: 300,
      differenceCents: 0,
    });
    expect(draft(29000)).toMatchObject({
      discountCents: 0,
      differenceCents: 1150,
    });
  });
});

describe('a single item without a unit price (Monetizze): deduced from the effective values', () => {
  const paid = (
    units: number,
    productOverride?: NormalizedOperation['productOverride'],
    over: Partial<NormalizedOperation> = {},
  ) =>
    sale({
      amountCents: 10000,
      freightCents: undefined,
      items: [
        {
          externalProductId: 'CAN-01',
          description: 'Caneca Esmaltada Branca',
          quantity: 1,
          soldQuantity: units,
        },
      ],
      ...(productOverride ? { productOverride } : {}),
      ...over,
    });

  describe.each([1, 3])('%i unit(s)', (units) => {
    it.each([
      ['nothing', {}, 10000, 10000],
      ['freight', { freightCents: 1000 }, 9000, 10000],
      ['other charges', { otherCents: 700 }, 9300, 10000],
      ['discount', { discountCents: 500 }, 10500, 10000],
      ['total paid', { paidCents: 12000 }, 12000, 12000],
      [
        'all four',
        {
          paidCents: 12000,
          freightCents: 1000,
          otherCents: 700,
          discountCents: 500,
        },
        10800,
        12000,
      ],
    ])('%s typed', (_what, typed, productsCents, total) => {
      const snapshot = paid(units, typed);
      const draft = draftProductSale(snapshot, input(snapshot));
      expect(draft).toMatchObject({
        productsCents,
        totalCents: total,
        paidCents: total,
        differenceCents: 0,
      });
      expect(draft.items[0].totalCents).toBe(productsCents);
      expect(draft.items[0].unitPrice).toBeCloseTo(
        productsCents / 100 / units,
        9,
      );
      expect(issued(snapshot).request.payments).toMatchObject([
        { amount: total / 100 },
      ]);
    });
  });

  it('adds back the discount the platform reports, and takes off its freight', () => {
    const snapshot = paid(1, undefined, {
      discountCents: 500,
      freightCents: 1000,
    });
    expect(draftProductSale(snapshot, input(snapshot))).toMatchObject({
      productsCents: 9500,
      discountCents: 500,
      totalCents: 10000,
    });
  });

  it.each([10000, 15000])(
    'has no known price when a freight of %i leaves nothing for the product',
    (freightCents) => {
      const snapshot = paid(1, { freightCents });
      expect(draftProductSale(snapshot, input(snapshot))).toMatchObject({
        productsCents: null,
        totalCents: null,
      });
      expect(reason(snapshot)).toBe('amount_mismatch');
    },
  );

  it('does not deduce the prices of several items', () => {
    const item = paid(1).items[0];
    const snapshot = paid(1, { freightCents: 1000 }, { items: [item, item] });
    expect(
      draftProductSale(snapshot, input(snapshot)).items.map((i) => i.unitPrice),
    ).toEqual([null, null]);
  });
});

describe('a unit price sent by the platform (Pagar.me, Eduzz) is never recomputed', () => {
  const typed = {
    paidCents: 50000,
    freightCents: 1000,
    otherCents: 700,
    discountCents: 500,
  };

  it.each([
    [
      'Pagar.me',
      new PagarmeConnector(),
      'pagarme/__fixtures__/order-paid.json',
    ],
    ['Eduzz', new EduzzConnector(), 'eduzz/__fixtures__/invoice-paid.json'],
  ])('%s', async (_name, connector: Connector, path) => {
    const snapshot = await normalize(connector, fixture(path));
    const corrected = { ...snapshot, productOverride: typed };
    const before = draftProductSale(snapshot, input(snapshot));
    const after = draftProductSale(corrected, input(corrected));
    expect(after.items.map((i) => [i.unitPrice, i.totalCents])).toEqual(
      before.items.map((i) => [i.unitPrice, i.totalCents]),
    );
    expect(after.totalCents).toBe(before.productsCents! - 500 + 1000 + 700);
  });
});

describe('municipalityByName', () => {
  it('matches the exact name within the UF, whatever the accents and punctuation', () => {
    expect(municipalityByName("alta floresta d'oeste", 'RO')?.code).toBe(
      '1100015',
    );
    expect(municipalityByName('SAO PAULO', 'sp')?.code).toBe('3550308');
    expect(municipalityByName('São Paulo', 'RJ')).toBeUndefined();
    expect(municipalityByName('S. Paulo', 'SP')).toBeUndefined();
  });
});
