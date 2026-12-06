import { accountNotice } from '@/shared/events/account-notice.events';
import type { ApplicationEventBus } from '@/shared/events/application-event-bus';
import type { ExpiringCertificateGroup } from '../domain/certificate.repository';

/**
 * The one place that builds the "certificate expiring / expired" notice, used by the midnight job
 * and by the emission path that finds a certificate expired first. One notice per certificate,
 * naming the live companies that use it; the listener sends each (certificate, stage) once.
 */
export function publishCertificateNotice(
  eventBus: Pick<ApplicationEventBus, 'publishBestEffort'>,
  tenantId: string,
  cert: Pick<
    ExpiringCertificateGroup,
    'certificateId' | 'purpose' | 'holderName' | 'companies' | 'validUntil'
  >,
  stage: 30 | 7 | 0,
): void {
  eventBus.publishBestEffort(
    accountNotice(tenantId, {
      kind: 'certificate-expiring',
      certificateId: cert.certificateId,
      purpose: cert.purpose,
      holderName: cert.holderName,
      companies: cert.companies,
      stage,
      validUntil: stage === 0 ? new Date() : cert.validUntil,
    }),
  );
}
