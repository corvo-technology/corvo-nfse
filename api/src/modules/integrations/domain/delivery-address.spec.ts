import { deliveryAddressFrom } from './delivery-address';

describe('deliveryAddressFrom', () => {
  it('trims, keeps numbers as text and normalizes zip and state', () => {
    expect(
      deliveryAddressFrom('shipping', {
        street: '  Rua Ficticia ',
        number: 10,
        zip: '01001-000',
        state: 'sp',
        municipalityCode: '3550308',
      }),
    ).toEqual({
      source: 'shipping',
      street: 'Rua Ficticia',
      number: '10',
      zip: '01001000',
      state: 'SP',
      municipalityCode: '3550308',
    });
  });

  it('leaves out what is not usable', () => {
    expect(
      deliveryAddressFrom('customer', {
        city: 'Cidade',
        state: 'Estado',
        zip: '123',
        district: '   ',
        complement: null,
      }),
    ).toEqual({ source: 'customer', city: 'Cidade' });
  });

  it.each([{}, { country: 'BR' }, { street: '', zip: '1' }])(
    'is absent when there is no address: %j',
    (raw) => {
      expect(deliveryAddressFrom('customer', raw)).toBeUndefined();
    },
  );
});
