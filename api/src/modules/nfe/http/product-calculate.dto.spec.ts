import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ProductCalculateDto } from './product-calculate.dto';

const check = (body: unknown) =>
  validate(plainToInstance(ProductCalculateDto, body), {
    whitelist: true,
    forbidNonWhitelisted: true,
  });

const item = { ncm: '61091000', cfop: '5102', quantity: 1, unitPrice: 10 };
const companyId = 'b0a0f1c2-0000-4000-8000-000000000001';

describe('ProductCalculateDto', () => {
  it('accepts the whole recipient of the emission body', async () => {
    const errors = await check({
      companyId,
      items: [item],
      recipient: {
        taxId: '123.456.789-09',
        name: 'Maria da Silva',
        email: 'maria@example.com',
        indIeDest: 9,
        stateRegistration: null,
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
    });
    expect(errors).toEqual([]);
  });

  it('still accepts only indIeDest and state', async () => {
    expect(
      await check({
        companyId,
        items: [item],
        recipient: { indIeDest: 9, state: 'SP' },
      }),
    ).toEqual([]);
  });

  it('still refuses a wrong indIeDest', async () => {
    const errors = await check({
      companyId,
      items: [item],
      recipient: { indIeDest: 5 },
    });
    expect(errors.length).toBeGreaterThan(0);
  });
});
