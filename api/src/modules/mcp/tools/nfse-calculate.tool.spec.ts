import 'reflect-metadata';
import { createNfseCalculateHandler } from './nfse-calculate.tool';

it('nfse_calculate uses the pre-emission calculation service', async () => {
  const calculate = jest
    .fn()
    .mockResolvedValue({ response: { status: 'ready', preEmission: true } });
  const handler = createNfseCalculateHandler({ calculate } as never);
  await expect(
    handler(
      {
        company_tax_id: '11222333000181',
        amount: 100,
        competence_date: '2026-10-22',
      },
      { tenantId: 'tenant-1', executionEnvironment: 'test' } as never,
    ),
  ).resolves.toEqual({ status: 'ready', preEmission: true });
  expect(calculate).toHaveBeenCalledWith(
    expect.objectContaining({ companyTaxId: '11222333000181', amount: 100 }),
    'tenant-1',
    'test',
  );
});

it('nfse_calculate passes the customer abroad and the foreign trade data', async () => {
  const calculate = jest
    .fn()
    .mockResolvedValue({ response: { status: 'ready' } });
  const handler = createNfseCalculateHandler({ calculate } as never);
  await handler(
    {
      company_tax_id: '11222333000181',
      amount: 100,
      customer: {
        name: 'Acme Inc.',
        foreign: {
          tax_id: '12-3456789',
          country: 'US',
          postal_code: '94105',
          city: 'San Francisco',
          region: 'CA',
          street: '1 Market St',
          number: '100',
          district: 'SoMa',
        },
      },
      foreign_trade: {
        service_mode: '1',
        relationship: '0',
        currency: '220',
        amount_in_currency: 20,
        support_mechanism_provider: '01',
        support_mechanism_taker: '01',
        temporary_goods_movement: '1',
      },
    },
    { tenantId: 'tenant-1', executionEnvironment: 'test' } as never,
  );
  expect(calculate).toHaveBeenCalledWith(
    expect.objectContaining({
      customer: expect.objectContaining({
        foreign: expect.objectContaining({ country: 'US' }) as unknown,
      }) as unknown,
      service: expect.objectContaining({
        foreignTrade: expect.objectContaining({
          serviceMode: '1',
          currency: '220',
          amountInCurrency: 20,
        }) as unknown,
      }) as unknown,
    }),
    'tenant-1',
    'test',
  );
});
