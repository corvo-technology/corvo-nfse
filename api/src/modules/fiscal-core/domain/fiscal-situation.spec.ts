import { adviseContingency, type FiscalSituation } from './fiscal-situation';

const calm: FiscalSituation = {
  breakerOpen: false,
  authorityReachable: true,
  network: 'ok',
};

describe('adviseContingency', () => {
  it.each<[string, Partial<FiscalSituation>, string]>([
    ['everything fine', {}, 'normal'],
    ['never probed', { authorityReachable: null }, 'normal'],
    ['emission failures alone', { network: 'emission_failures' }, 'normal'],
    ['portal down alone', { network: 'portal_down' }, 'normal'],
    [
      'breaker opened by failures of several tenants',
      { breakerOpen: true, breakerTenants: 2 },
      'authority_down',
    ],
    [
      'breaker opened by one tenant only (its own certificate, say)',
      { breakerOpen: true, breakerTenants: 1 },
      'normal',
    ],
    ['breaker open without a tenant count', { breakerOpen: true }, 'normal'],
    ['probe fails', { authorityReachable: false }, 'authority_down'],
    [
      'no government host answers',
      { network: 'gov_unreachable_from_us' },
      'our_network',
    ],
    ['nothing answers', { network: 'no_internet' }, 'no_internet'],
  ])('%s', (_name, change, expected) => {
    expect(adviseContingency({ ...calm, ...change })).toBe(expected);
  });

  it('puts no_internet before our_network before authority_down', () => {
    const bad = {
      breakerOpen: true,
      breakerTenants: 3,
      authorityReachable: false,
    };
    expect(
      adviseContingency({ ...bad, network: 'gov_unreachable_from_us' }),
    ).toBe('our_network');
    expect(adviseContingency({ ...bad, network: 'no_internet' })).toBe(
      'no_internet',
    );
  });
});
