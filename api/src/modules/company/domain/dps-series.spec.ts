import { DpsSeriesInvalidError, parseDpsSeries } from './dps-series';

describe('parseDpsSeries', () => {
  it.each([
    ['1', '1'],
    ['007', '7'],
    [' 2 ', '2'],
    ['9999', '9999'],
    ['89999', '89999'],
    ['00012', '12'],
  ])('accepts %p as %p', (raw, expected) => {
    expect(parseDpsSeries(raw)).toBe(expected);
  });

  it.each(['0', '0000', '90000', '99999', 'ab', '', '1.5', '-1', '123456'])(
    'refuses %p',
    (raw) => {
      expect(() => parseDpsSeries(raw)).toThrow(DpsSeriesInvalidError);
    },
  );

  it('refuses a value that is not text', () => {
    expect(() => parseDpsSeries(7)).toThrow(DpsSeriesInvalidError);
    expect(() => parseDpsSeries(undefined)).toThrow(DpsSeriesInvalidError);
  });
});
