import type {
  AuthorityId,
  Uf,
} from '@/modules/fiscal-core/domain/ports/authority.port';

export type UtcOffset = '-02:00' | '-03:00' | '-04:00' | '-05:00';

export interface UfInfo {
  /** IBGE code of the UF (cUF). */
  cUF: string;
  /** Authority that serves model 55 for this UF. */
  authorizer55: AuthorityId;
  /**
   * Authority that serves model 65 (NFC-e) for this UF. The SVRS service page
   * (https://dfe-portal.svrs.rs.gov.br/NFCe/Servicos, read on 2026-12-26) lists own NFC-e
   * authorizers for AM, GO, MS, MT, PR, RS and SP, plus the SVRS; ENCAT
   * (https://nfce.encat.org/desenvolvedor/webservices-p/ and .../webservices-h/) also lists MG.
   * Every other UF is `SVRS` by deduction, because neither list gives it an authorizer of its own.
   * CE: ENCAT still shows an old server of its own in homologação (version 2/3.10, no 4.00, absent
   * from the SVRS page), so it goes to the SVRS. AM has no rows in `ENDPOINTS_65` yet (no NFC-e
   * addresses configured). A UF without them answers `UF_NOT_ENABLED`.
   */
  authorizer65: AuthorityId;
  /** Civil offset of the UF (Brazil has no DST since 2019). */
  utcOffset: UtcOffset;
  /**
   * Contingency authority of the UF for the NF-e (`tpEmis` 6 = SVCAN, 7 = SVCRS), per the Ato COTEPE
   * 39/2012 as listed in the Portal NF-e "Relação de Serviços Web" (last verified 2026-11-26).
   */
  svc: 'SVCAN' | 'SVCRS';
}

/**
 * Source of the authorizers: sped-nfe `storage/autorizadores.json` (mirror, 2026-11-23) and design
 * spec section 4 [verificado só no espelho]. IBGE codes are the official table.
 */
export const UF_TABLE: Record<Uf, UfInfo> = {
  AC: {
    cUF: '12',
    authorizer55: 'SVRS',
    authorizer65: 'SVRS',
    utcOffset: '-05:00',
    svc: 'SVCAN',
  },
  AL: {
    cUF: '27',
    authorizer55: 'SVRS',
    authorizer65: 'SVRS',
    utcOffset: '-03:00',
    svc: 'SVCAN',
  },
  AM: {
    cUF: '13',
    authorizer55: 'AM',
    authorizer65: 'AM',
    utcOffset: '-04:00',
    svc: 'SVCRS',
  },
  AP: {
    cUF: '16',
    authorizer55: 'SVRS',
    authorizer65: 'SVRS',
    utcOffset: '-03:00',
    svc: 'SVCAN',
  },
  BA: {
    cUF: '29',
    authorizer55: 'BA',
    authorizer65: 'SVRS',
    utcOffset: '-03:00',
    svc: 'SVCRS',
  },
  CE: {
    cUF: '23',
    authorizer55: 'SVRS',
    authorizer65: 'SVRS',
    utcOffset: '-03:00',
    svc: 'SVCAN',
  },
  DF: {
    cUF: '53',
    authorizer55: 'SVRS',
    authorizer65: 'SVRS',
    utcOffset: '-03:00',
    svc: 'SVCAN',
  },
  ES: {
    cUF: '32',
    authorizer55: 'SVRS',
    authorizer65: 'SVRS',
    utcOffset: '-03:00',
    svc: 'SVCAN',
  },
  GO: {
    cUF: '52',
    authorizer55: 'GO',
    authorizer65: 'GO',
    utcOffset: '-03:00',
    svc: 'SVCRS',
  },
  MA: {
    cUF: '21',
    authorizer55: 'SVAN',
    authorizer65: 'SVRS',
    utcOffset: '-03:00',
    svc: 'SVCRS',
  },
  MG: {
    cUF: '31',
    authorizer55: 'MG',
    authorizer65: 'MG',
    utcOffset: '-03:00',
    svc: 'SVCAN',
  },
  MS: {
    cUF: '50',
    authorizer55: 'MS',
    authorizer65: 'MS',
    utcOffset: '-04:00',
    svc: 'SVCRS',
  },
  MT: {
    cUF: '51',
    authorizer55: 'MT',
    authorizer65: 'MT',
    utcOffset: '-04:00',
    svc: 'SVCRS',
  },
  PA: {
    cUF: '15',
    authorizer55: 'SVRS',
    authorizer65: 'SVRS',
    utcOffset: '-03:00',
    svc: 'SVCAN',
  },
  PB: {
    cUF: '25',
    authorizer55: 'SVRS',
    authorizer65: 'SVRS',
    utcOffset: '-03:00',
    svc: 'SVCAN',
  },
  PE: {
    cUF: '26',
    authorizer55: 'PE',
    authorizer65: 'SVRS',
    utcOffset: '-03:00',
    svc: 'SVCRS',
  },
  PI: {
    cUF: '22',
    authorizer55: 'SVRS',
    authorizer65: 'SVRS',
    utcOffset: '-03:00',
    svc: 'SVCAN',
  },
  PR: {
    cUF: '41',
    authorizer55: 'PR',
    authorizer65: 'PR',
    utcOffset: '-03:00',
    svc: 'SVCRS',
  },
  RJ: {
    cUF: '33',
    authorizer55: 'SVRS',
    authorizer65: 'SVRS',
    utcOffset: '-03:00',
    svc: 'SVCAN',
  },
  RN: {
    cUF: '24',
    authorizer55: 'SVRS',
    authorizer65: 'SVRS',
    utcOffset: '-03:00',
    svc: 'SVCAN',
  },
  RO: {
    cUF: '11',
    authorizer55: 'SVRS',
    authorizer65: 'SVRS',
    utcOffset: '-04:00',
    svc: 'SVCAN',
  },
  RR: {
    cUF: '14',
    authorizer55: 'SVRS',
    authorizer65: 'SVRS',
    utcOffset: '-04:00',
    svc: 'SVCAN',
  },
  RS: {
    cUF: '43',
    authorizer55: 'RS',
    authorizer65: 'RS',
    utcOffset: '-03:00',
    svc: 'SVCAN',
  },
  SC: {
    cUF: '42',
    authorizer55: 'SVRS',
    authorizer65: 'SVRS',
    utcOffset: '-03:00',
    svc: 'SVCAN',
  },
  SE: {
    cUF: '28',
    authorizer55: 'SVRS',
    authorizer65: 'SVRS',
    utcOffset: '-03:00',
    svc: 'SVCAN',
  },
  SP: {
    cUF: '35',
    authorizer55: 'SP',
    authorizer65: 'SP',
    utcOffset: '-03:00',
    svc: 'SVCAN',
  },
  TO: {
    cUF: '17',
    authorizer55: 'SVRS',
    authorizer65: 'SVRS',
    utcOffset: '-03:00',
    svc: 'SVCAN',
  },
};

export function isUf(value: string): value is Uf {
  return value in UF_TABLE;
}

/** dhEmi in the issuer UF's civil time: ISO with offset, no milliseconds. */
export function dhEmiFor(uf: Uf, now: Date): string {
  const offset = UF_TABLE[uf].utcOffset;
  const hours = Number(offset.slice(0, 3));
  const shifted = new Date(now.getTime() + hours * 3_600_000);
  return `${shifted.toISOString().slice(0, 19)}${offset}`;
}

export type SvcAuthorityId = 'SVC-AN' | 'SVC-RS';

/**
 * Contingency authority (tpEmis 6 = SVC-AN, 7 = SVC-RS) of each UF, per the Portal NF-e "Relação de
 * Serviços Web" (last verified 2026-11-26). Data only for now: nothing emits in contingency yet.
 * The SVC-AN URLs are the SVAN ones and the SVC-RS URLs are the SVRS ones (same hosts and paths),
 * so no extra rows are needed in `ENDPOINTS`.
 */
export const SVC_AUTHORITY_BY_UF: Record<Uf, SvcAuthorityId> = {
  AC: 'SVC-RS',
  AL: 'SVC-RS',
  AM: 'SVC-AN',
  AP: 'SVC-RS',
  BA: 'SVC-AN',
  CE: 'SVC-AN',
  DF: 'SVC-RS',
  ES: 'SVC-RS',
  GO: 'SVC-AN',
  MA: 'SVC-AN',
  MG: 'SVC-RS',
  MS: 'SVC-AN',
  MT: 'SVC-AN',
  PA: 'SVC-AN',
  PB: 'SVC-RS',
  PE: 'SVC-AN',
  PI: 'SVC-AN',
  PR: 'SVC-AN',
  RJ: 'SVC-RS',
  RN: 'SVC-RS',
  RO: 'SVC-RS',
  RR: 'SVC-RS',
  RS: 'SVC-RS',
  SC: 'SVC-RS',
  SE: 'SVC-RS',
  SP: 'SVC-RS',
  TO: 'SVC-RS',
};

/** Authority whose URLs a contingency authority uses. */
export const SVC_URL_AUTHORITY: Record<SvcAuthorityId, AuthorityId> = {
  'SVC-AN': 'SVAN',
  'SVC-RS': 'SVRS',
};
