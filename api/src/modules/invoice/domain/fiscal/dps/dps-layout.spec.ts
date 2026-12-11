import {
  resolveDpsLayout,
  layoutPolicyAt,
  DEFAULT_NT009_CUTOVER_AT,
} from './dps-layout';

describe('resolveDpsLayout', () => {
  it.each([
    ['auto', 'production', '2026-12-31T23:59:59-03:00', 'rtc-v1.01'],
    ['auto', 'production', '2027-01-01T02:59:59Z', 'rtc-v1.01'],
    ['auto', 'production', '2027-01-01T00:00:00-03:00', 'nt009-r1'],
    ['auto', 'production', '2027-01-01T03:00:00Z', 'nt009-r1'],
    ['auto', 'restricted', '2026-12-06T23:59:59-03:00', 'nt009-r1'],
    ['auto', 'restricted', '2027-01-01T00:00:00-03:00', 'nt009-r1'],
    ['rtc-v1.01', 'restricted', '2026-12-08T00:00:00-03:00', 'rtc-v1.01'],
    ['nt009-r1', 'restricted', '2026-12-06T23:59:59-03:00', 'nt009-r1'],
  ] as const)(
    '%s / %s / %s -> %s',
    (configured, sefinEnvironment, at, expected) => {
      expect(
        resolveDpsLayout({
          configured,
          sefinEnvironment,
          cutoverAt: DEFAULT_NT009_CUTOVER_AT,
          at: new Date(at),
        }),
      ).toBe(expected);
    },
  );
  it('honors a custom cutover', () => {
    expect(
      resolveDpsLayout({
        configured: 'auto',
        sefinEnvironment: 'production',
        cutoverAt: '2027-03-01T00:00:00-03:00',
        at: new Date(DEFAULT_NT009_CUTOVER_AT),
      }),
    ).toBe('rtc-v1.01');
  });
});

describe('layoutPolicyAt: a note created before the cutover and sent after it', () => {
  const cutoverAt = '2027-01-01T00:00:00-03:00';
  const dhEmi = new Date('2026-12-31T23:59:00-03:00');
  const layoutOf = (now: string) =>
    resolveDpsLayout({
      ...layoutPolicyAt({ cutoverAt }, new Date(now)),
      configured: 'auto',
      sefinEnvironment: 'production',
      at: dhEmi,
    });

  it('keeps the old layout while the cutover has not come', () => {
    expect(layoutOf('2026-12-31T23:59:30-03:00')).toBe('rtc-v1.01');
  });
  it('uses the new layout from the cutover on, whatever the dhEmi', () => {
    expect(layoutOf('2027-01-01T00:00:00-03:00')).toBe('nt009-r1');
    expect(layoutOf('2027-01-01T00:05:00-03:00')).toBe('nt009-r1');
  });
  it('does not change the policy when no cutover was configured and it has not come', () => {
    const policy = {};
    expect(layoutPolicyAt(policy, new Date('2026-12-01T00:00:00-03:00'))).toBe(
      policy,
    );
  });
});
