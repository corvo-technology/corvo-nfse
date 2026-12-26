import { rejectFiltersOfAll } from './invoice-routes';

describe('rejectFiltersOfAll', () => {
  it.each(['integration', 'schedule', 'import'])(
    'accepts origin=%s, which every type answers',
    (origin) => {
      expect(() => rejectFiltersOfAll({ origin })).not.toThrow();
    },
  );

  it.each([
    { origin: 'dashboard' },
    { origin: 'api' },
    { from: '2026-12-01' },
    { origin: 'import', customerTaxId: '12345678909' },
  ])('refuses %j', (query) => {
    expect(() => rejectFiltersOfAll(query)).toThrow(
      'Request validation failed',
    );
  });
});
