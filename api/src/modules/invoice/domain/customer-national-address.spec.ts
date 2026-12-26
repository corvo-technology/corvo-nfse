import { nationalAddressOf } from './customer-national-address';

const complete = {
  street: 'Rua Principal',
  number: '100',
  district: 'Centro',
  zip: '11010-000',
  cityCode: '3548500',
};

describe('nationalAddressOf', () => {
  it('returns the address with a clean CEP', () => {
    expect(nationalAddressOf({ ...complete, complement: ' Sala 2 ' })).toEqual({
      cityCode: '3548500',
      zip: '11010000',
      street: 'Rua Principal',
      number: '100',
      district: 'Centro',
      complement: 'Sala 2',
    });
  });

  it('falls back to municipalityCode when cityCode is not sent', () => {
    const { cityCode: _cityCode, ...rest } = complete;
    expect(nationalAddressOf({ ...rest, municipalityCode: '3550308' })).toEqual(
      expect.objectContaining({ cityCode: '3550308' }),
    );
  });

  it.each(['street', 'number', 'district', 'zip', 'cityCode'] as const)(
    'is null when %s is missing',
    (field) => {
      expect(nationalAddressOf({ ...complete, [field]: undefined })).toBeNull();
    },
  );

  it('is null for a missing address or an invalid city code', () => {
    expect(nationalAddressOf(undefined)).toBeNull();
    expect(nationalAddressOf({ ...complete, cityCode: '123' })).toBeNull();
  });
});
