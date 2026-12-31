import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  CreateServiceFavoriteDto,
  UpdateServiceFavoriteDto,
} from './service-favorites.dto';
import { toProductRow } from './product-row';

const fields = async (body: Record<string, unknown>) =>
  (await validate(plainToInstance(CreateServiceFavoriteDto, body))).map(
    (e) => e.property,
  );

describe('CreateServiceFavoriteDto', () => {
  it('a service (default) needs label, description and service code', async () => {
    expect(await fields({})).toEqual(
      expect.arrayContaining(['label', 'description', 'serviceCode']),
    );
    expect(
      await fields({
        label: 'Mensalidade',
        description: 'Consultoria',
        serviceCode: '010101',
      }),
    ).toEqual([]);
  });

  it('a product only needs its name; NCM and price keep their format when sent', async () => {
    expect(await fields({ kind: 'product', description: 'Camiseta' })).toEqual(
      [],
    );
    expect(
      await fields({
        kind: 'product',
        description: 'Camiseta',
        ncm: null,
        unitPrice: null,
      }),
    ).toEqual([]);
    expect(
      await fields({
        kind: 'product',
        description: 'Camiseta',
        ncm: '61091000',
        unitPrice: 49.9,
      }),
    ).toEqual([]);
    expect(
      await fields({
        kind: 'product',
        description: 'x',
        ncm: '123',
        unitPrice: -1,
      }),
    ).toEqual(expect.arrayContaining(['ncm', 'unitPrice']));
    expect(
      await fields({
        kind: 'product',
        description: 'x',
        ncm: '61091000',
        unitPrice: 1,
        csosn: '900',
        cfop: '51',
      }),
    ).toEqual(expect.arrayContaining(['csosn', 'cfop']));
  });

  it('refuses an unknown kind', async () => {
    expect(await fields({ kind: 'other', description: 'x' })).toContain('kind');
  });
});

describe('cfopInterstate', () => {
  const product = {
    kind: 'product',
    description: 'x',
    ncm: '61091000',
    unitPrice: 1,
  };

  it('starts with 6 and has 4 digits; cfop keeps the old rule', async () => {
    for (const cfopInterstate of ['5102', '610', '61020'])
      expect(await fields({ ...product, cfopInterstate })).toEqual([
        'cfopInterstate',
      ]);
    expect(
      await fields({ ...product, cfopInterstate: '6102', cfop: '6102' }),
    ).toEqual([]);
  });
});

describe('UpdateServiceFavoriteDto', () => {
  const invalid = async (body: Record<string, unknown>) =>
    (await validate(plainToInstance(UpdateServiceFavoriteDto, body))).map(
      (e) => e.property,
    );

  it('accepts null only on optional fields', async () => {
    expect(
      await invalid({
        code: null,
        gtin: null,
        cest: null,
        cfop: null,
        cfopInterstate: null,
        unit: null,
        csosn: null,
        origin: null,
        ncm: null,
        unitPrice: null,
      }),
    ).toEqual([]);
    expect(await invalid({ description: null })).toEqual(['description']);
    expect(await invalid({ ncm: '123', unitPrice: -1 })).toEqual([
      'ncm',
      'unitPrice',
    ]);
  });
});

describe('toProductRow', () => {
  it('answers the field and the reason of a bad item', async () => {
    await expect(toProductRow({ ncm: '61091000' })).resolves.toMatchObject({
      errors: expect.arrayContaining([
        expect.objectContaining({
          field: 'description',
          code: 'ERROR_REQUIRED',
        }),
      ]) as unknown,
    });
    await expect(
      toProductRow({ description: 'x', ncm: '123' }),
    ).resolves.toMatchObject({ errors: [{ field: 'ncm' }] });
    await expect(
      toProductRow({
        description: 'x',
        ncm: '61091000',
        unitPrice: 1,
        price: 2,
      }),
    ).resolves.toMatchObject({ errors: [{ field: 'price' }] });
    await expect(toProductRow('x')).resolves.toHaveProperty('errors');
  });

  it('keeps NCM and price left out as undefined and null as null', async () => {
    await expect(toProductRow({ description: 'x' })).resolves.toMatchObject({
      input: { ncm: undefined, unitPrice: undefined },
    });
    await expect(
      toProductRow({ description: 'x', ncm: null, unitPrice: null }),
    ).resolves.toMatchObject({ input: { ncm: null, unitPrice: null } });
  });
});
