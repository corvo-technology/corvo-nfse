import type { CompanyCertificateSummary } from '@/modules/company/domain/i-company-certificate-reader';
import type { CompanyProps } from '@/modules/company/domain/company';
import { maskTaxIdsInText } from '@/shared/http/sensitive-presenters';

/** A holder name that is safe to show: any CPF or CNPJ written in it is hidden. */
export function safeHolderName(name: string): string {
  return maskTaxIdsInText(name) ?? '';
}

/**
 * The certificate fields a company shows to the agent: which certificate it issues with (its own
 * or the office's), the holder's NAME and the validity, and the state of the procuration.
 * The holder's CPF/CNPJ never leaves, and a refusal text goes out with every tax id hidden.
 */
export function certificateFields(
  snapshot: Pick<
    CompanyProps,
    'proxyStatus' | 'proxyCheckedAt' | 'proxyLastError'
  >,
  summary: CompanyCertificateSummary | undefined,
) {
  const proxy = summary?.source === 'proxy';
  return {
    certificate: summary
      ? {
          id: summary.id,
          source: summary.source,
          holder_name: safeHolderName(summary.holderName),
          valid_until: summary.validUntil.toISOString(),
        }
      : null,
    // Only an office certificate has a procuration to check.
    proxy_status: proxy ? (snapshot.proxyStatus ?? 'unknown') : null,
    ...(proxy && snapshot.proxyLastError
      ? { proxy_error: maskTaxIdsInText(snapshot.proxyLastError) }
      : {}),
  };
}
