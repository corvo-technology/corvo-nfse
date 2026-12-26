import type { Company } from '@/modules/company/domain/company';
import type { Certificate, CertificateHolder } from './certificate';

/** What the caller is about to do with the certificate; strategies may refuse some uses. */
export type CertificateUse =
  | 'nfse.issue'
  | 'nfse.query'
  | 'nfse.cancel'
  | 'nfse.distribution'
  | 'nfse.municipality'
  | 'nfe'
  | 'nfce'
  | 'nfe.cadastro';

/** The decrypted certificate and the facts a caller needs to act with it. */
export interface ResolvedCertificate {
  certificateId: string;
  pfxBuffer: Buffer;
  password: string;
  source: 'own' | 'proxy';
  holder: CertificateHolder;
  /** Who signs the event (cancellation) as its author. */
  eventAuthor: { cnpj: string } | { cpf: string };
  /** Tax id to pass when querying the national portal on behalf of a company; only for a proxy. */
  portalQueryCnpj?: string;
}

export interface CertificateStrategy {
  resolve(
    company: Company,
    cert: Certificate,
    use: CertificateUse,
    secret: { pfxBuffer: Buffer; password: string },
  ): ResolvedCertificate;
}
