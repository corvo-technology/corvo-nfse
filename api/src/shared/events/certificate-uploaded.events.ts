import type { ExecutionEnvironment } from '@/shared/domain/execution-environment';

export const CERTIFICATE_UPLOADED = 'certificate.uploaded';

/** A valid certificate was saved for the company and the company already points to it. */
export type CertificateUploadedEvent = {
  name: typeof CERTIFICATE_UPLOADED;
  tenantId: string;
  companyId: string;
  environment: ExecutionEnvironment;
};

export function certificateUploaded(
  tenantId: string,
  companyId: string,
  environment: ExecutionEnvironment,
): CertificateUploadedEvent {
  return { name: CERTIFICATE_UPLOADED, tenantId, companyId, environment };
}
