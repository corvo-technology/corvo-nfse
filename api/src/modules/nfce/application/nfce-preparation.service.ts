import { Inject, Injectable } from '@nestjs/common';
import { ICertificateRepository } from '@/modules/certificate/domain/certificate.repository';
import { CompanyService } from '@/modules/company/application/company.service';
import { ICompanyNfeSettingsRepository } from '@/modules/company/domain/company-nfe-settings.repository';
import type { NfeSettings } from '@/modules/company/domain/nfe-settings';
import { runValidators } from '@/modules/fiscal-core/application/emission-pipeline';
import { NfeEmissionPreconditions } from '@/modules/fiscal-core/application/nfe-emission-preconditions';
import {
  nfeConfigurationError,
  nfeValidationFailed,
} from '@/modules/nfe/application/nfe-errors';
import { nfeIssuerOf } from '@/modules/nfe/application/nfe-issuer';
import { ProductFiscalService } from '@/modules/nfe/application/fiscal/product-fiscal.service';
import type { PreparedNfe } from '@/modules/nfe/application/nfe-preparation.service';
import type { ExecutionEnvironment } from '@/shared/domain/execution-environment';
import { buildNfceDraft } from '../domain/nfce-draft';
import type { NfceInput } from '../domain/nfce-input';
import { NFCE_PRE_SEND_VALIDATORS } from '../domain/validators';

/**
 * The checks every way into a NFC-e shares (the dry-run now, the emission later): the company and
 * release preconditions for model 65, then the validators. It writes nothing and numbers nothing.
 */
@Injectable()
export class NfcePreparation {
  constructor(
    private readonly companies: CompanyService,
    @Inject(ICompanyNfeSettingsRepository)
    private readonly settingsRepository: ICompanyNfeSettingsRepository,
    private readonly preconditions: NfeEmissionPreconditions,
    private readonly productFiscal: ProductFiscalService,
    private readonly certificates: ICertificateRepository,
  ) {}

  async prepare(
    tenantId: string,
    environment: ExecutionEnvironment,
    input: NfceInput,
  ): Promise<PreparedNfe> {
    const company = await this.companies.findById(
      input.companyId,
      tenantId,
      environment,
    );
    const settings = await this.settingsRepository.find(
      input.companyId,
      tenantId,
    );
    // The company may point to a procuração certificate, which can never issue NF-e/NFC-e.
    const certificate = company.certificateId
      ? await this.certificates.findById(
          company.certificateId,
          tenantId,
          environment,
        )
      : null;
    const blocked = this.preconditions.check({
      environment,
      company,
      settings,
      model: 65,
      certificatePurpose: certificate?.purpose,
    });
    if (blocked) throw nfeConfigurationError(blocked);
    const issuer = nfeIssuerOf(company, settings);
    // `settings` is set: `nfeIssuerOf` would have thrown otherwise.
    const built = buildNfceDraft(
      input,
      issuer,
      settings as NfeSettings,
      environment,
    );
    const issues = await runValidators(NFCE_PRE_SEND_VALIDATORS, built, {
      environment,
    });
    if (issues.length > 0) throw nfeValidationFailed(issues);
    // Same engine as the NF-e: vTotTrib, the Simples credit and the like; what the customer sent wins.
    const { draft, warnings } = await this.productFiscal.enrich(
      built,
      input.items,
      settings as NfeSettings,
    );
    return {
      company,
      settings: settings as NfeSettings,
      issuer,
      draft,
      warnings,
    };
  }
}
