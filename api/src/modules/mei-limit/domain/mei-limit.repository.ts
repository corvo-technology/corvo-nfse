import type { RevenueCents } from './mei-limit';

export interface MeiCompanyRef {
  id: string;
  legalName: string;
  openingDate: string | null;
}

export interface PortalNoteInput {
  companyId: string;
  environment: string;
  accessKey: string;
  /** CNPJ of the provider, from the access key: only the company's own notes are kept. */
  issuerTaxId: string;
  issuedAt: Date;
  amount: number;
}

/** Year revenue by source and the small tables the MEI limit owns. Everything is scoped by workspace. */
export abstract class IMeiLimitRepository {
  /**
   * A. Notes Corvo issued: authorized (a cancelled one is not), live, emitted in the calendar year
   *    (America/Sao_Paulo). NFS-e by its service value, NF-e and NFC-e by `vNF`.
   * B. NFS-e the portal feed shows the company issued, that are not Corvo's (by access key) and that
   *    the portal did not cancel later (`cancelEventTypes`).
   * C. What the MEI typed as billed outside Corvo.
   */
  abstract revenue(
    tenantId: string,
    companyId: string,
    year: number,
    cancelEventTypes: readonly string[],
  ): Promise<RevenueCents>;
  abstract setManualRevenue(
    tenantId: string,
    companyId: string,
    year: number,
    amount: number,
  ): Promise<void>;
  /** Writing the same access key again changes nothing. */
  abstract recordPortalNote(
    tenantId: string,
    note: PortalNoteInput,
  ): Promise<void>;
  /** Live companies of the workspace whose current fiscal profile is MEI. */
  abstract listLiveMeiCompanies(tenantId: string): Promise<MeiCompanyRef[]>;
  /** True only for the call that recorded it: a second worker or a re-run gets false. */
  abstract claimNotice(
    tenantId: string,
    companyId: string,
    year: number,
    level: 80 | 100,
  ): Promise<boolean>;
  /** Gives the claim back when the e-mail could not be queued, so the next run tries again. */
  abstract releaseNotice(
    tenantId: string,
    companyId: string,
    year: number,
    level: 80 | 100,
  ): Promise<void>;
}
