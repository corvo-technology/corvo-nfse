import { parseEnvConfig } from './env.schema';
import configuration from './configuration';

const parse = (values: Record<string, string> = {}) =>
  parseEnvConfig({ NODE_ENV: 'test', ...values });

describe('referral program environment', () => {
  it('is off by default with the standard rules', () => {
    expect(parse()).toMatchObject({
      REFERRAL_ENABLED: false,
      REFERRAL_FIRST_PAYMENT_PERCENT: 30,
      REFERRAL_RECURRING_PERCENT: 30,
      REFERRAL_COMMISSION_MONTHS: 12,
      REFERRAL_HOLD_DAYS: 30,
      REFERRAL_MIN_PAYOUT_CENTS: 2000,
      REFERRAL_ATTRIBUTION_DAYS: 30,
    });
  });

  it.each([
    ['REFERRAL_FIRST_PAYMENT_PERCENT', '101'],
    ['REFERRAL_RECURRING_PERCENT', '2.5'],
    ['REFERRAL_COMMISSION_MONTHS', '0'],
    ['REFERRAL_HOLD_DAYS', '-1'],
    ['REFERRAL_MIN_PAYOUT_CENTS', '0'],
    ['REFERRAL_ATTRIBUTION_DAYS', '0'],
  ])('refuses %s=%s', (key, value) => {
    expect(() => parse({ [key]: value })).toThrow();
  });

  it('does not exist in a self-hosted install, whatever the flag says', () => {
    const previous = { ...process.env };
    try {
      process.env.NODE_ENV = 'test';
      process.env.REFERRAL_ENABLED = 'true';
      process.env.DEPLOYMENT_MODE = 'cloud';
      expect(configuration().referrals.enabled).toBe(true);
      process.env.DEPLOYMENT_MODE = 'self_hosted';
      expect(configuration().referrals.enabled).toBe(false);
    } finally {
      process.env = previous;
    }
  });
});
