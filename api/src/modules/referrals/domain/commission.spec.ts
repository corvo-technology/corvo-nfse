import { commissionOf, reversedCents } from './commission';
import { isReferralCode, newReferralCode } from './referral-code';
import { maskPixKey, normalizePixKey } from './pix-key';
import { referredDisplayName } from './display-name';

const rates = { firstPercent: 30, recurringPercent: 10 };
const monthly = { kind: 'plan' as const, cycle: 'monthly' as const };
const annual = { kind: 'plan' as const, cycle: 'annual' as const };
const notes = { kind: 'avulso' as const, cycle: null };

describe('commissionOf', () => {
  it('pays 30% on the first monthly fee and 10% on renewals', () => {
    expect(
      commissionOf({ ...monthly, baseCents: 10_000 }, true, rates),
    ).toMatchObject({ kind: 'first_monthly', amountCents: 3_000 });
    expect(
      commissionOf({ ...monthly, baseCents: 10_000 }, false, rates),
    ).toMatchObject({ kind: 'renewal', amountCents: 1_000 });
  });

  it('splits a first annual plan into 1/12 at 30% and 11/12 at 10%', () => {
    expect(
      commissionOf({ ...annual, baseCents: 120_000 }, true, rates),
    ).toMatchObject({ kind: 'annual', amountCents: 14_000 });
    expect(
      commissionOf({ ...annual, baseCents: 120_000 }, false, rates),
    ).toMatchObject({ kind: 'annual', amountCents: 12_000 });
  });

  it('pays 10% on one-off notes, before or after the first fee', () => {
    for (const first of [true, false])
      expect(
        commissionOf({ ...notes, baseCents: 990 }, first, rates),
      ).toMatchObject({ kind: 'avulso', firstPercent: 0, amountCents: 99 });
  });

  it('rounds down once, in whole cents', () => {
    expect(
      commissionOf({ ...monthly, baseCents: 4_999 }, true, rates).amountCents,
    ).toBe(1_499);
    expect(
      commissionOf({ ...notes, baseCents: 9 }, false, rates).amountCents,
    ).toBe(0);
    // 100.000 / 12 = 8333 at 30% and 91667 at 10% = 11666.6
    expect(
      commissionOf({ ...annual, baseCents: 100_000 }, true, rates).amountCents,
    ).toBe(11_666);
  });

  it('earns nothing on a payment of zero', () => {
    expect(
      commissionOf({ ...monthly, baseCents: 0 }, true, rates).amountCents,
    ).toBe(0);
  });
});

describe('reversedCents', () => {
  it('takes back in proportion and everything on a full refund', () => {
    expect(reversedCents(3_000, 10_000, 0)).toBe(0);
    expect(reversedCents(3_000, 10_000, 5_000)).toBe(1_500);
    expect(reversedCents(99, 990, 330)).toBe(33);
    expect(reversedCents(3_000, 10_000, 10_000)).toBe(3_000);
    expect(reversedCents(3_000, 10_000, 12_000)).toBe(3_000);
  });
});

describe('referral code, Pix key and name', () => {
  it('generates codes that are hard to guess and recognisable', () => {
    const codes = new Set(Array.from({ length: 200 }, newReferralCode));
    expect(codes.size).toBe(200);
    expect([...codes].every(isReferralCode)).toBe(true);
    expect(isReferralCode('abc')).toBe(false);
    expect(isReferralCode('https://ex')).toBe(false);
  });

  it('accepts the Pix key formats and never shows them whole', () => {
    expect(normalizePixKey(' Ana@Example.com ')).toBe('ana@example.com');
    expect(normalizePixKey('529.982.247-25')).toBe('52998224725');
    expect(normalizePixKey('+55 (11) 90000-0000')).toBe('+5511900000000');
    expect(normalizePixKey('123')).toBeNull();
    expect(normalizePixKey('11111111111')).toBeNull();
    expect(maskPixKey('ana@example.com')).toBe('an•••@example.com');
    expect(maskPixKey('52998224725')).toBe('•••• 4725');
  });

  it('keeps only the first name and the last initial', () => {
    expect(referredDisplayName('Maria de Souza Lima')).toBe('Maria L.');
    expect(referredDisplayName('Maria')).toBe('Maria');
    expect(referredDisplayName('maria@example.com')).toBeNull();
    expect(referredDisplayName('Acme 12.345.678/0001-95')).toBe('Acme');
    expect(referredDisplayName('  ')).toBeNull();
  });
});

describe('commissionOf with the same percent on every payment (30/30)', () => {
  const flat = { firstPercent: 30, recurringPercent: 30 };

  it.each([
    ['first monthly fee', 'plan', 'monthly', true, 9_990, 2_997],
    ['renewal', 'plan', 'monthly', false, 9_990, 2_997],
    ['first annual plan', 'plan', 'annual', true, 100_000, 30_000],
    ['annual renewal', 'plan', 'annual', false, 100_000, 30_000],
    ['one-off notes before a plan', 'avulso', null, true, 990, 297],
    ['one-off notes after a plan', 'avulso', null, false, 990, 297],
  ] as const)('%s', (_name, kind, cycle, firstPlan, baseCents, expected) => {
    expect(
      commissionOf({ baseCents, kind, cycle }, firstPlan, flat).amountCents,
    ).toBe(expected);
  });

  it('pays exactly 30% of an annual plan: split in twelfths, rounded once', () => {
    for (let baseCents = 1; baseCents <= 200_000; baseCents += 1) {
      const { amountCents } = commissionOf(
        { baseCents, kind: 'plan', cycle: 'annual' },
        true,
        flat,
      );
      // Integer arithmetic: the whole cents of 30% of the total, none lost to the split.
      const expected = (baseCents * 30 - ((baseCents * 30) % 100)) / 100;
      if (amountCents !== expected)
        throw new Error(`${baseCents}: ${amountCents} != ${expected}`);
    }
  });
});
