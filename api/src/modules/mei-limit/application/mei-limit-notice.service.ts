import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  meiLimitEmail,
  type MeiLimitEmailInput,
} from '@/infra/external/email/email-templates';
import { TenantWorkDiscovery } from '@/infra/persistence/typeorm/tenant-work-discovery';
import { TenantRecipientsService } from '@/modules/credits-alerts/tenant-recipients.service';
import { EmailService } from '@/modules/email/application/email.service';
import { formatBrl } from '@/shared/utils/currency';
import { currentYear } from '../domain/mei-limit';
import {
  IMeiLimitRepository,
  type MeiCompanyRef,
} from '../domain/mei-limit.repository';
import { MeiLimitService } from './mei-limit.service';

const DEFAULT_APP_URL = 'https://www.corvo.tech/app';

export interface MeiNoticeSummary {
  tenants: number;
  sent: number;
}

/**
 * Once a day: a live MEI company whose year revenue reached 80% of the limit gets ONE e-mail, and
 * another ONE when it passes 100%, each at most once per company and year. The unique key of
 * `mei_limit_notices` decides, so two workers or a re-run never send twice. The e-mail goes to the
 * workspace admins (like the manual review warnings). A failure to queue it gives the claim back
 * so the next run tries again. Past 100% in one jump, only the 100% e-mail is sent.
 */
@Injectable()
export class MeiLimitNoticeService {
  private readonly logger = new Logger(MeiLimitNoticeService.name);

  constructor(
    private readonly discovery: TenantWorkDiscovery,
    private readonly repository: IMeiLimitRepository,
    private readonly limits: MeiLimitService,
    private readonly recipients: TenantRecipientsService,
    private readonly email: EmailService,
    private readonly config: ConfigService,
  ) {}

  async run(now: Date = new Date()): Promise<MeiNoticeSummary> {
    let tenants = 0;
    let sent = 0;
    await this.discovery.visit('mei-limit', async (tenantId) => {
      tenants += 1;
      try {
        sent += await this.checkTenant(tenantId, now);
      } catch (error: unknown) {
        this.logger.error(
          { err: error, tenantId },
          'Could not check the MEI limit of the workspace',
        );
      }
    });
    this.logger.log({ tenants, sent }, 'MEI limit notices done');
    return { tenants, sent };
  }

  async checkTenant(tenantId: string, now: Date): Promise<number> {
    const year = currentYear(now);
    let sent = 0;
    for (const company of await this.repository.listLiveMeiCompanies(
      tenantId,
    )) {
      try {
        if (await this.checkCompany(tenantId, company, year)) sent += 1;
      } catch (error: unknown) {
        this.logger.error(
          { err: error, tenantId, companyId: company.id },
          'Could not check the MEI limit of the company',
        );
      }
    }
    return sent;
  }

  /** True when an e-mail was queued for the company. */
  private async checkCompany(
    tenantId: string,
    company: MeiCompanyRef,
    year: number,
  ): Promise<boolean> {
    const { figures, applicable } = await this.limits.year(
      tenantId,
      'live',
      company.id,
      year,
      { fillOpeningDate: false },
    );
    if (!applicable) return false;
    const level =
      figures.status === 'exceeded' || figures.status === 'tolerance_exceeded'
        ? 100
        : figures.status === 'near'
          ? 80
          : null;
    if (level === null) return false;
    // Over the limit in one jump: the 80% e-mail would only be noise afterwards.
    if (level === 100)
      await this.repository.claimNotice(tenantId, company.id, year, 80);
    if (!(await this.repository.claimNotice(tenantId, company.id, year, level)))
      return false;
    try {
      await this.tellAdmins(tenantId, company, level, figures);
      return true;
    } catch (error: unknown) {
      await this.repository.releaseNotice(tenantId, company.id, year, level);
      this.logger.error(
        { err: error, tenantId, companyId: company.id, level },
        'Could not queue the MEI limit e-mail',
      );
      return false;
    }
  }

  private page(path: string): string {
    const base = (this.config.get<string>('APP_URL') ?? DEFAULT_APP_URL)
      .replace(/\/+$/, '')
      .replace(/\/app$/, '');
    return `${base}/app/${path}`;
  }

  private async tellAdmins(
    tenantId: string,
    company: MeiCompanyRef,
    level: 80 | 100,
    figures: Awaited<ReturnType<MeiLimitService['year']>>['figures'],
  ): Promise<void> {
    const to = await this.recipients.adminEmailsFor(tenantId);
    if (to.length === 0) {
      this.logger.warn({ event: 'mei_limit_notice_no_admins', tenantId });
      return;
    }
    const over = figures.revenue.total > figures.limit;
    const input: MeiLimitEmailInput = {
      level,
      companyName: company.legalName,
      year: figures.year,
      billed: formatBrl(figures.revenue.total),
      limit: formatBrl(figures.limit),
      difference: formatBrl(
        over
          ? Math.round((figures.revenue.total - figures.limit) * 100) / 100
          : figures.remaining,
      ),
      over,
      tolerance: formatBrl(figures.toleranceLimit),
      percent: `${String(figures.percentUsed).replace('.', ',')}%`,
      url: this.page(`companies/${company.id}`),
    };
    const message = meiLimitEmail(input);
    for (const address of to) await this.email.enqueueNotice(address, message);
  }
}
