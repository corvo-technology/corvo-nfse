import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CompanyFiscalProfileService } from '@/modules/company/application/company-fiscal-profile.service';
import { CompanyService } from '@/modules/company/application/company.service';
import type { Company } from '@/modules/company/domain/company';
import { ICompanyRepository } from '@/modules/company/domain/company.repository';
import { CANCEL_EVENT_TYPES } from '@/modules/portal-sync/application/portal-event';
import { computeTotals, type TotalsItem } from '@/modules/nfe/domain/totals';
import type { ExecutionEnvironment } from '@/shared/domain/execution-environment';
import {
  currentYear,
  figures,
  MEI_LIMIT_NOTE,
  toCents,
  warningForNote,
  yearLimit,
  type MeiLimitFigures,
  type MeiWarning,
  type RevenueCents,
} from '../domain/mei-limit';
import { IMeiLimitRepository } from '../domain/mei-limit.repository';

export type MeiLimitView =
  | { applicable: false; year: number }
  | ({ applicable: true; note: string } & MeiLimitFigures);

/** The limit of a company for one year: the figures and whether the company is a MEI at all. */
export interface MeiYear {
  applicable: boolean;
  year: number;
  figures: MeiLimitFigures;
  revenueCents: RevenueCents;
}

const DEFAULT_LIMIT = 81000;

/**
 * The yearly revenue limit of a MEI (R$ 81.000, `MEI_ANNUAL_LIMIT`; proportional in the year the
 * company opened). Year revenue is A (notes Corvo issued) + B (NFS-e issued outside Corvo and read
 * from the national portal) + C (what the MEI typed). Only the live environment counts.
 */
@Injectable()
export class MeiLimitService {
  private readonly logger = new Logger(MeiLimitService.name);

  constructor(
    private readonly repository: IMeiLimitRepository,
    private readonly companies: CompanyService,
    private readonly companyRepository: ICompanyRepository,
    private readonly profiles: CompanyFiscalProfileService,
    private readonly config: ConfigService,
  ) {}

  annualLimit(): number {
    return this.config.get<number>('MEI_ANNUAL_LIMIT') ?? DEFAULT_LIMIT;
  }

  /** Only a company whose current fiscal profile is MEI has a limit. */
  private async isMei(companyId: string, tenantId: string): Promise<boolean> {
    return (
      (await this.profiles.current(companyId, tenantId))?.taxRegime === 'MEI'
    );
  }

  /**
   * The opening date is saved when the company has none: it is taken from the public CNPJ registry
   * (best effort). Unknown means the full limit.
   */
  private async openingDateOf(
    company: Company,
    tenantId: string,
    fill: boolean,
  ): Promise<string | null> {
    if (company.openingDate) return company.openingDate;
    if (!fill) return null;
    const found = await this.companies.registryOpeningDate(company.taxId);
    if (!found) return null;
    try {
      company.update({ openingDate: found });
      await this.companyRepository.save(company, tenantId);
    } catch (error: unknown) {
      this.logger.warn(
        { companyId: company.id, err: error },
        'Could not save the opening date',
      );
    }
    return found;
  }

  async year(
    tenantId: string,
    environment: ExecutionEnvironment,
    companyId: string,
    year: number = currentYear(),
    options: { fillOpeningDate?: boolean } = {},
  ): Promise<MeiYear> {
    const company = await this.companies.findById(
      companyId,
      tenantId,
      environment,
    );
    const applicable = await this.isMei(companyId, tenantId);
    const openingDate = applicable
      ? await this.openingDateOf(
          company,
          tenantId,
          options.fillOpeningDate ?? true,
        )
      : (company.openingDate ?? null);
    const revenueCents: RevenueCents = applicable
      ? await this.repository.revenue(
          tenantId,
          companyId,
          year,
          CANCEL_EVENT_TYPES,
        )
      : { corvo: 0, portal: 0, manual: 0 };
    return {
      applicable,
      year,
      revenueCents,
      figures: figures({
        year,
        annualLimit: this.annualLimit(),
        openingDate,
        revenue: revenueCents,
      }),
    };
  }

  async status(
    tenantId: string,
    environment: ExecutionEnvironment,
    companyId: string,
    year?: number,
  ): Promise<MeiLimitView> {
    const result = await this.year(tenantId, environment, companyId, year);
    if (!result.applicable) return { applicable: false, year: result.year };
    return { applicable: true, note: MEI_LIMIT_NOTE, ...result.figures };
  }

  async setManualRevenue(
    tenantId: string,
    environment: ExecutionEnvironment,
    companyId: string,
    year: number,
    amount: number,
  ): Promise<MeiLimitView> {
    // Fails with 404 for a company that is not the caller's.
    await this.companies.findById(companyId, tenantId, environment);
    await this.repository.setManualRevenue(tenantId, companyId, year, amount);
    return this.status(tenantId, environment, companyId, year);
  }

  /** The same warning for an NF-e or NFC-e: the note is worth the `vNF` of its items. */
  warningsForGoods(
    tenantId: string,
    environment: ExecutionEnvironment,
    companyId: string,
    items: TotalsItem[],
  ): Promise<MeiWarning[]> {
    const amount = computeTotals(items).vNF / 100;
    return this.warningsFor(tenantId, environment, companyId, amount);
  }

  /**
   * The warning for a note of `amount` reais about to be issued, as a list of zero or one item
   * (the highest level). Only a live MEI company gets one, and a failure here never blocks emission.
   */
  async warningsFor(
    tenantId: string,
    environment: ExecutionEnvironment,
    companyId: string,
    amount: number,
    now: Date = new Date(),
  ): Promise<MeiWarning[]> {
    if (environment !== 'live') return [];
    try {
      const year = currentYear(now);
      const result = await this.year(tenantId, environment, companyId, year, {
        fillOpeningDate: false,
      });
      if (!result.applicable) return [];
      const warning = warningForNote({
        year,
        limit: yearLimit(this.annualLimit(), result.figures.openingDate, year),
        revenueCents:
          result.revenueCents.corvo +
          result.revenueCents.portal +
          result.revenueCents.manual,
        noteCents: toCents(amount),
      });
      return warning ? [warning] : [];
    } catch (error: unknown) {
      this.logger.warn(
        { companyId, err: error },
        'Could not check the MEI limit',
      );
      return [];
    }
  }
}
