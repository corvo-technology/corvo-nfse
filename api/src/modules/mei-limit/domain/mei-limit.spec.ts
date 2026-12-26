import {
  figures,
  monthsActive,
  statusOf,
  warningForNote,
  yearLimit,
} from './mei-limit';

const cents = (reais: number) => Math.round(reais * 100);

describe('monthsActive', () => {
  it('counts the opening month in full in the year the company opened', () => {
    expect(monthsActive('2026-01-31', 2026)).toBe(12);
    expect(monthsActive('2026-03-15', 2026)).toBe(10);
    expect(monthsActive('2026-12-01', 2026)).toBe(1);
  });

  it('is a full year when it opened before, or when the date is unknown or after the year', () => {
    expect(monthsActive('2024-06-10', 2026)).toBe(12);
    expect(monthsActive(null, 2026)).toBe(12);
    expect(monthsActive(undefined, 2026)).toBe(12);
    expect(monthsActive('2027-02-01', 2026)).toBe(12);
  });
});

describe('yearLimit', () => {
  it('is 81000 a full year, with 20% of tolerance (97200)', () => {
    expect(yearLimit(81000, null, 2026)).toEqual({
      limitCents: cents(81000),
      toleranceCents: cents(97200),
      proportional: false,
    });
  });

  it('is proportional in the first year: 6750 a month', () => {
    const limit = yearLimit(81000, '2026-04-20', 2026);
    expect(limit.limitCents).toBe(cents(6750 * 9));
    expect(limit.toleranceCents).toBe(cents(6750 * 9 * 1.2));
    expect(limit.proportional).toBe(true);
  });

  it('follows MEI_ANNUAL_LIMIT', () => {
    expect(yearLimit(60000, '2026-07-01', 2026).limitCents).toBe(cents(30000));
  });
});

describe('statusOf', () => {
  const limit = yearLimit(81000, null, 2026);

  it('is ok below 80%, near from 80% up to the limit', () => {
    expect(statusOf(cents(64799.99), limit)).toBe('ok');
    expect(statusOf(cents(64800), limit)).toBe('near');
    expect(statusOf(cents(81000), limit)).toBe('near');
  });

  it('is exceeded above 100% and tolerance_exceeded above 120%', () => {
    expect(statusOf(cents(81000.01), limit)).toBe('exceeded');
    expect(statusOf(cents(97200), limit)).toBe('exceeded');
    expect(statusOf(cents(97200.01), limit)).toBe('tolerance_exceeded');
  });
});

describe('figures', () => {
  it('sums the three sources and reports the use of the limit', () => {
    const result = figures({
      year: 2026,
      annualLimit: 81000,
      openingDate: null,
      revenue: {
        corvo: cents(30000),
        portal: cents(10000.5),
        manual: cents(1000),
      },
    });
    expect(result.revenue).toEqual({
      total: 41000.5,
      corvo: 30000,
      portal: 10000.5,
      manual: 1000,
    });
    expect(result.remaining).toBe(39999.5);
    expect(result.percentUsed).toBe(50.6);
    expect(result.status).toBe('ok');
    expect(result.toleranceLimit).toBe(97200);
    expect(result.proportional).toBe(false);
  });

  it('has nothing remaining past the limit and still reports the percent', () => {
    const result = figures({
      year: 2026,
      annualLimit: 81000,
      openingDate: null,
      revenue: { corvo: cents(100000), portal: 0, manual: 0 },
    });
    expect(result.remaining).toBe(0);
    expect(result.percentUsed).toBe(123.5);
    expect(result.status).toBe('tolerance_exceeded');
  });

  it('uses the proportional limit of the first year', () => {
    const result = figures({
      year: 2026,
      annualLimit: 81000,
      openingDate: '2026-07-05',
      revenue: { corvo: cents(33000), portal: 0, manual: 0 },
    });
    expect(result.limit).toBe(40500);
    expect(result.proportional).toBe(true);
    expect(result.status).toBe('near');
  });
});

describe('warningForNote', () => {
  const limit = yearLimit(81000, null, 2026);
  const warn = (revenue: number, note: number) =>
    warningForNote({
      year: 2026,
      limit,
      revenueCents: cents(revenue),
      noteCents: cents(note),
    });

  it('says nothing while revenue plus the note stays within the limit', () => {
    expect(warn(80000, 1000)).toBeNull();
  });

  it('warns past the limit, with the amounts in pt and en', () => {
    const warning = warn(80000, 1000.01);
    expect(warning?.code).toBe('MEI_LIMIT_EXCEEDED');
    expect(warning?.message).toContain('R$ 81.000,01');
    expect(warning?.message).toContain('R$ 81,000.01');
    expect(warning?.message).toContain('R$ 97.200,00');
  });

  it('warns about the tolerance past 120%, and only with that code', () => {
    expect(warn(97000, 200)).toMatchObject({ code: 'MEI_LIMIT_EXCEEDED' });
    const warning = warn(97000, 200.01);
    expect(warning?.code).toBe('MEI_LIMIT_TOLERANCE_EXCEEDED');
    expect(warning?.message).toContain('desde janeiro');
  });
});
