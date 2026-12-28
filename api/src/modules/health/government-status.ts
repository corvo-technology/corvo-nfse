import { UF_TABLE } from '@/infra/external/nfe/sefaz/uf';
import {
  adviseContingency,
  MIN_TENANTS_FOR_OUTAGE,
  type FiscalSituation,
} from '@/modules/fiscal-core/domain/fiscal-situation';
import {
  nfceBreakerAuthority,
  nfeBreakerAuthority,
} from '@/modules/invoice/application/fiscal-portal-breaker';

export type GovernmentState = 'ok' | 'unstable' | 'unknown';

/** A probe or check older than this says nothing about now. */
export const FRESH_MS = 5 * 60_000;

export interface NfseSignals {
  breakerOpen: boolean;
  breakerTenants: number;
  /** The connection monitor: what it saw and when it last looked. */
  network: FiscalSituation['network'];
  checkedAt: Date | null;
  recentlyAuthorized: boolean;
}

export function nfseState(s: NfseSignals, now: Date): GovernmentState {
  // One company's failures never make the portal "unstable" for everybody to read.
  if (s.breakerOpen && s.breakerTenants >= MIN_TENANTS_FOR_OUTAGE)
    return 'unstable';
  const fresh =
    s.checkedAt !== null && now.getTime() - s.checkedAt.getTime() <= FRESH_MS;
  if (fresh && s.network === 'portal_down') return 'unstable';
  return seenWorking(s, fresh) ? 'ok' : 'unknown';
}

/** Something recent says it works, and nothing says otherwise or that we cannot tell. */
function seenWorking(s: NfseSignals, fresh: boolean): boolean {
  if (s.breakerOpen) return false;
  if (s.network === 'no_internet' || s.network === 'gov_unreachable_from_us')
    return false;
  return s.recentlyAuthorized || (fresh && s.network === 'ok');
}

export interface SefazAuthoritySignals {
  /** Breaker and probe name, production only: `nfe-sp-1`, `nfce-svrs-1`. */
  authority: string;
  situation: FiscalSituation;
  /** True when the last probe is recent. */
  probeFresh: boolean;
}

export interface SefazSignals {
  authorities: SefazAuthoritySignals[];
  network: FiscalSituation['network'];
  /** UFs with recent communication failures from more than one tenant. */
  failingUfs: string[];
  /** UFs whose NF-e go through the SEFAZ Virtual de Contingência. */
  contingencyUfs: string[];
  recentlyAuthorized: boolean;
}

export interface SefazState {
  status: GovernmentState;
  unstableStates: number;
}

/** Every production authority a UF depends on. */
export function productionAuthorities(): string[] {
  return [
    ...new Set(
      Object.values(UF_TABLE).flatMap((info) => [
        nfeBreakerAuthority(info.authorizer55, 1),
        nfceBreakerAuthority(info.authorizer65, 1),
      ]),
    ),
  ];
}

export function sefazState(s: SefazSignals): SefazState {
  // With our own network in trouble, neither the probes nor the failures say anything about SEFAZ.
  if (s.network === 'no_internet' || s.network === 'gov_unreachable_from_us')
    return { status: 'unknown', unstableStates: 0 };

  const down = new Set(
    s.authorities
      .filter((a) => adviseContingency(a.situation) === 'authority_down')
      .map((a) => a.authority),
  );
  const unstable = new Set([...s.failingUfs, ...s.contingencyUfs]);
  for (const [uf, info] of Object.entries(UF_TABLE))
    if (
      down.has(nfeBreakerAuthority(info.authorizer55, 1)) ||
      down.has(nfceBreakerAuthority(info.authorizer65, 1))
    )
      unstable.add(uf);
  if (unstable.size > 0)
    return { status: 'unstable', unstableStates: unstable.size };

  const probed = s.authorities.some(
    (a) => a.probeFresh && a.situation.authorityReachable === true,
  );
  return {
    status: probed || s.recentlyAuthorized ? 'ok' : 'unknown',
    unstableStates: 0,
  };
}
