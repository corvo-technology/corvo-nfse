import type { FiscalSituation } from '@/modules/fiscal-core/domain/fiscal-situation';
import {
  nfseState,
  productionAuthorities,
  sefazState,
  type NfseSignals,
  type SefazSignals,
} from './government-status';

const now = new Date('2026-12-28T12:00:00.000Z');
const fresh = new Date(now.getTime() - 60_000);
const old = new Date(now.getTime() - 3_600_000);

const nfse: NfseSignals = {
  breakerOpen: false,
  breakerTenants: 0,
  network: 'ok',
  checkedAt: fresh,
  recentlyAuthorized: false,
};

describe('nfseState', () => {
  const cases: [string, Partial<NfseSignals>, string][] = [
    ['ok with a recent check', {}, 'ok'],
    ['unknown with an old check', { checkedAt: old }, 'unknown'],
    ['unknown with no check', { checkedAt: null }, 'unknown'],
    [
      'ok with a recent authorization',
      { checkedAt: null, recentlyAuthorized: true },
      'ok',
    ],
    [
      'unstable with the breaker open',
      { breakerOpen: true, breakerTenants: 2 },
      'unstable',
    ],
    [
      'not unstable for one tenant',
      { breakerOpen: true, breakerTenants: 1 },
      'unknown',
    ],
    [
      'unstable when the portal does not answer',
      { network: 'portal_down' },
      'unstable',
    ],
    [
      'unknown when an old check saw it down',
      { network: 'portal_down', checkedAt: old },
      'unknown',
    ],
    [
      'unknown when our network is the problem',
      { network: 'gov_unreachable_from_us' },
      'unknown',
    ],
    [
      'unknown with no internet',
      { network: 'no_internet', recentlyAuthorized: true },
      'unknown',
    ],
  ];
  it.each(cases)('is %s', (_name, change, expected) => {
    expect(nfseState({ ...nfse, ...change }, now)).toBe(expected);
  });
});

const healthy: FiscalSituation = {
  breakerOpen: false,
  breakerTenants: 0,
  authorityReachable: null,
  network: 'ok',
};

function sefaz(
  change: Partial<SefazSignals> = {},
  situations: Record<string, Partial<FiscalSituation>> = {},
  probeFresh = false,
): SefazSignals {
  return {
    authorities: productionAuthorities().map((authority) => ({
      authority,
      situation: { ...healthy, ...situations[authority] },
      probeFresh,
    })),
    network: 'ok',
    failingUfs: [],
    contingencyUfs: [],
    recentlyAuthorized: false,
    ...change,
  };
}

describe('sefazState', () => {
  it('names production authorities only', () => {
    expect(productionAuthorities()).toContain('nfe-sp-1');
    expect(productionAuthorities()).toContain('nfce-svrs-1');
    expect(productionAuthorities().every((a) => a.endsWith('-1'))).toBe(true);
  });

  it('is unknown with no probe and no authorization', () => {
    expect(sefazState(sefaz())).toEqual({
      status: 'unknown',
      unstableStates: 0,
    });
  });

  it('is ok with a recent probe that answered', () => {
    const signals = sefaz(
      {},
      { 'nfe-sp-1': { authorityReachable: true } },
      true,
    );
    expect(sefazState(signals).status).toBe('ok');
  });

  it('counts one state once, whatever the number of signals', () => {
    const signals = sefaz(
      { failingUfs: ['SP'], contingencyUfs: ['SP'] },
      { 'nfe-sp-1': { authorityReachable: false } },
    );
    expect(sefazState(signals)).toEqual({
      status: 'unstable',
      unstableStates: 1,
    });
  });

  it('counts every state served by a shared authority', () => {
    const signals = sefaz(
      {},
      { 'nfe-svrs-1': { breakerOpen: true, breakerTenants: 2 } },
    );
    expect(sefazState(signals).unstableStates).toBeGreaterThan(5);
  });

  it('ignores a breaker opened by one tenant', () => {
    const signals = sefaz(
      {},
      { 'nfe-sp-1': { breakerOpen: true, breakerTenants: 1 } },
    );
    expect(sefazState(signals).status).toBe('unknown');
  });

  it('is unknown when our own network is the problem', () => {
    const signals = sefaz({
      network: 'gov_unreachable_from_us',
      failingUfs: ['SP'],
    });
    expect(sefazState(signals)).toEqual({
      status: 'unknown',
      unstableStates: 0,
    });
  });
});
