import { TenantWorkDiscovery } from '@/infra/persistence/typeorm/tenant-work-discovery';
import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { observeScheduledTask } from '@/shared/observability/scheduled-task-telemetry';
import {
  ICertificateRepository,
  type ExpiringCertificateGroup,
} from '../domain/certificate.repository';
import { ApplicationEventBus } from '@/shared/events/application-event-bus';
import { accountNotice } from '@/shared/events/account-notice.events';
import { ICompanyRepository } from '@/modules/company/domain/company.repository';

/**
 * Daily cron that marks expired certificates and recomputes
 * company setup status in batch (2 queries total, no N+1).
 */
@Injectable()
export class CertificateExpiryScheduler {
  private readonly logger = new Logger(CertificateExpiryScheduler.name);

  constructor(
    private readonly discovery: TenantWorkDiscovery,
    private readonly certRepo: ICertificateRepository,
    private readonly companyRepo: ICompanyRepository,
    private readonly eventBus: ApplicationEventBus,
  ) {}

  @Cron(CronExpression.EVERY_DAY_AT_MIDNIGHT)
  async handleExpiry(): Promise<void> {
    await observeScheduledTask('certificate.expiry', () => this.expire());
  }

  private async expire(): Promise<void> {
    await this.discovery.visit('certificate-expiry', async (tenantId) => {
      // 1) Batch: mark all expired active certificates as 'expired'
      const expired = await this.certRepo.expireAndListAffected(tenantId);

      await this.warnExpiring(tenantId);
      if (expired.length === 0) return;
      this.announceExpired(tenantId, expired);

      // 2) Batch: recompute setup status for affected companies
      const companyIds = expired.flatMap((cert) => cert.allCompanyIds);
      await this.companyRepo.batchRecomputeStatus(companyIds, tenantId);

      this.logger.log(
        `Marked ${companyIds.length} company(ies) as pending_setup after certificate expiry`,
      );
    });
  }

  /** 30 and 7 days before: one notice per certificate, which the listener sends once per stage. */
  private async warnExpiring(tenantId: string): Promise<void> {
    const soon = await this.certRepo.findExpiringSoon(tenantId, 30);
    const week = Date.now() + 7 * 86_400_000;
    for (const cert of soon)
      this.publish(tenantId, cert, cert.validUntil.getTime() <= week ? 7 : 30);
  }

  /** Once expired: one notice per certificate, naming the live companies that use it. */
  private announceExpired(
    tenantId: string,
    expired: ExpiringCertificateGroup[],
  ): void {
    for (const cert of expired)
      if (cert.companies.length > 0) this.publish(tenantId, cert, 0);
  }

  private publish(
    tenantId: string,
    cert: ExpiringCertificateGroup,
    stage: 30 | 7 | 0,
  ): void {
    this.eventBus.publishBestEffort(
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
}
