import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  manualReviewOpsEmail,
  manualReviewWarningEmail,
  type ManualReviewNote,
} from '@/infra/external/email/email-templates';
import { TenantWorkDiscovery } from '@/infra/persistence/typeorm/tenant-work-discovery';
import { TenantRecipientsService } from '@/modules/credits-alerts/tenant-recipients.service';
import { EmailService } from '@/modules/email/application/email.service';
import { opsAlertEmails } from '@/modules/portal-reachability/portal-reachability.monitor';
import {
  ManualReviewWarningRepository,
  type DueWarning,
  type ReviewDocumentType,
} from './infra/manual-review-warning.repository';

const DEFAULT_APP_URL = 'https://www.corvo.tech/app';
const DAY_MS = 86_400_000;
/** Notes listed in one e-mail; the rest is counted. */
const NOTES_PER_EMAIL = 10;

const LABELS: Record<ReviewDocumentType, string> = {
  nfse: 'NFS-e',
  nfe: 'NF-e',
  nfce: 'NFC-e',
};

export interface WarningSummary {
  tenants: number;
  warned: number;
}

/**
 * A live note still in manual review after `MANUAL_REVIEW_WARN_FIRST_DAYS` days (stage 1) and again
 * `MANUAL_REVIEW_WARN_LAST_BEFORE_MAX_DAYS` days before the sweep stops looking at it (stage 2) gets
 * ONE warning per stage: an e-mail to the workspace admins and one to `OPS_ALERT_EMAILS`. The unique
 * key of `manual_review_warnings` decides, so two workers or a re-run never warn twice. A failure to
 * queue the admins' e-mail gives the claim back so the next run tries again. Test notes are skipped.
 */
@Injectable()
export class ManualReviewWarningService {
  private readonly logger = new Logger(ManualReviewWarningService.name);

  constructor(
    private readonly discovery: TenantWorkDiscovery,
    private readonly warnings: ManualReviewWarningRepository,
    private readonly recipients: TenantRecipientsService,
    private readonly email: EmailService,
    private readonly config: ConfigService,
  ) {}

  async run(now: Date = new Date()): Promise<WarningSummary> {
    if (!(this.config.get<boolean>('MANUAL_REVIEW_WARN_ENABLED') ?? true))
      return { tenants: 0, warned: 0 };
    const tenants = new Set<string>();
    for (const kind of [
      'manual-review-sweep',
      'nfe-manual-review-sweep',
    ] as const)
      await this.discovery.visit(kind, (tenantId) => {
        tenants.add(tenantId);
        return Promise.resolve();
      });
    let warned = 0;
    for (const tenantId of tenants) {
      try {
        warned += await this.warnTenant(tenantId, now);
      } catch (error: unknown) {
        this.logger.error(
          { err: error, tenantId },
          'Could not warn about notes in manual review',
        );
      }
    }
    this.logger.log(
      { tenants: tenants.size, warned },
      'Manual review warnings done',
    );
    return { tenants: tenants.size, warned };
  }

  private async warnTenant(tenantId: string, now: Date): Promise<number> {
    const maxAgeDays =
      this.config.get<number>('MANUAL_REVIEW_SWEEP_MAX_AGE_DAYS') ?? 30;
    const firstDays =
      this.config.get<number>('MANUAL_REVIEW_WARN_FIRST_DAYS') ?? 3;
    const beforeMax =
      this.config.get<number>('MANUAL_REVIEW_WARN_LAST_BEFORE_MAX_DAYS') ?? 5;
    // The last warning never comes before the first one.
    const lastDays = Math.max(firstDays + 1, maxAgeDays - beforeMax);
    const due = await this.warnings.due(tenantId, firstDays, lastDays, now);
    const claimed: DueWarning[] = [];
    for (const warning of due)
      if (await this.warnings.claim(tenantId, warning)) claimed.push(warning);
    let warned = 0;
    for (const stage of [1, 2] as const) {
      const group = claimed.filter((w) => w.stage === stage);
      if (group.length === 0) continue;
      try {
        await this.tellAdmins(tenantId, group, stage === 2);
      } catch (error: unknown) {
        for (const warning of group)
          await this.warnings.release(tenantId, warning);
        this.logger.error(
          { err: error, tenantId, stage },
          'Could not queue the manual review warning e-mail',
        );
        continue;
      }
      warned += group.length;
      await this.tellOps(tenantId, group, stage === 2, now);
    }
    return warned;
  }

  private page(path: string): string {
    const base = (this.config.get<string>('APP_URL') ?? DEFAULT_APP_URL)
      .replace(/\/+$/, '')
      .replace(/\/app$/, '');
    return `${base}/app/${path}`;
  }

  private label(warning: DueWarning): string {
    return `${LABELS[warning.documentType]}${warning.number ? ` ${warning.number}` : ''}`;
  }

  private async tellAdmins(
    tenantId: string,
    group: DueWarning[],
    final: boolean,
  ): Promise<void> {
    const to = await this.recipients.adminEmailsFor(tenantId);
    if (to.length === 0) {
      this.logger.warn({ event: 'manual_review_warning_no_admins', tenantId });
      return;
    }
    const notes: ManualReviewNote[] = group
      .slice(0, NOTES_PER_EMAIL)
      .map((w) => ({
        label: this.label(w),
        url: this.page(`invoices/${w.documentId}`),
        reason: w.reason,
      }));
    const message = manualReviewWarningEmail({
      notes,
      more: group.length - notes.length,
      final,
    });
    for (const address of to) await this.email.enqueueNotice(address, message);
  }

  /** The platform team's copy. A failure here never undoes the warning the admins already got. */
  private async tellOps(
    tenantId: string,
    group: DueWarning[],
    final: boolean,
    now: Date,
  ): Promise<void> {
    const to = opsAlertEmails(this.config.get<string>('OPS_ALERT_EMAILS'));
    this.logger.warn({
      event: 'manual_review_warning',
      tenantId,
      count: group.length,
      final,
    });
    if (to.length === 0) return;
    const message = manualReviewOpsEmail({
      tenantId,
      count: group.length,
      final,
      rows: group
        .slice(0, NOTES_PER_EMAIL)
        .map((w): [string, string] => [
          `${this.label(w)} (${w.documentId})`,
          `${Math.floor((now.getTime() - w.enteredAt.getTime()) / DAY_MS)} dias em revisão`,
        ]),
    });
    for (const address of to) {
      try {
        await this.email.enqueueNotice(address, message);
      } catch (error: unknown) {
        this.logger.error(
          { err: error, tenantId },
          'Could not queue the manual review ops e-mail',
        );
      }
    }
  }
}
