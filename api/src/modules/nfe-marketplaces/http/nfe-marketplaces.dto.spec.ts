import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { SaveNfeMarketplaceDto } from './nfe-marketplaces.dto';

const fields = async (body: Record<string, unknown>) =>
  (await validate(plainToInstance(SaveNfeMarketplaceDto, body))).map(
    (e) => e.property,
  );

const valid = {
  name: 'TikTok Shop',
  cnpj: '11.222.333/0001-81',
  storeId: 'minha-loja',
};

describe('SaveNfeMarketplaceDto', () => {
  it('needs a name, the platform CNPJ and the store id', async () => {
    expect(await fields(valid)).toEqual([]);
    expect(await fields({ ...valid, cnpj: '11222333000181' })).toEqual([]);
    expect(await fields({})).toEqual(
      expect.arrayContaining(['name', 'cnpj', 'storeId']),
    );
  });

  it('bounds the sizes: name up to 60, store id 2 to 60 (idCadIntTran), CNPJ 14 to 18', async () => {
    expect(await fields({ ...valid, name: '   ' })).toEqual(['name']);
    expect(await fields({ ...valid, name: 'x'.repeat(61) })).toEqual(['name']);
    expect(await fields({ ...valid, storeId: ' x ' })).toEqual(['storeId']);
    expect(await fields({ ...valid, storeId: 'x'.repeat(61) })).toEqual([
      'storeId',
    ]);
    expect(await fields({ ...valid, storeId: 'x'.repeat(60) })).toEqual([]);
    expect(await fields({ ...valid, cnpj: '1122233300018' })).toEqual(['cnpj']);
    expect(await fields({ ...valid, cnpj: '11.222.333/0001-811' })).toEqual([
      'cnpj',
    ]);
  });

  it('trims the CNPJ before checking its size', async () => {
    const dto = plainToInstance(SaveNfeMarketplaceDto, {
      ...valid,
      cnpj: '  11.222.333/0001-81  ',
    });
    expect(dto.cnpj).toBe('11.222.333/0001-81');
    expect(await validate(dto)).toEqual([]);
  });
});
