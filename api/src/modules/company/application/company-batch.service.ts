import { Injectable, UnprocessableEntityException } from '@nestjs/common';
import { isValidCnpj, normalizeCnpj } from '@/shared/fiscal/cnpj';
import { FiscalValidationError } from '@/shared/fiscal/fiscal-validation-error';
import type { ExecutionEnvironment } from '@/shared/domain/execution-environment';
import { CertificateService } from '@/modules/certificate/application/certificate.service';
import { QuotaExceededError } from '@/modules/plans/application/quota.service';
import { SimplesRegistryPort } from '../domain/registry-check';
import type { CnpjProfile } from '../domain/registry-check';
import type { CreateCompanyInput, TaxRegime } from '../domain/company';
import {
  CompanyAlreadyExistsError,
  TaxRegimeNotSupportedError,
} from '../domain/errors';
import { CompanyService } from './company.service';

/** How many CNPJs one call may carry: each one costs a public registry lookup. */
export const COMPANY_BATCH_MAX_ITEMS = 100;

export interface CompanyBatchItem {
  cnpj: string;
  regime?: TaxRegime;
  aliquota?: string;
}

export type CompanyBatchItemStatus = 'created' | 'exists' | 'error';

export interface CompanyBatchItemResult {
  cnpj: string;
  status: CompanyBatchItemStatus;
  companyId?: string;
  code?: string;
  message?: string;
}

export interface CompanyBatchResult {
  results: CompanyBatchItemResult[];
  created: number;
  exists: number;
  errors: number;
}

export class BatchTooLargeError extends UnprocessableEntityException {
  constructor(max: number) {
    super({
      code: 'BATCH_TOO_LARGE',
      message: `Envie no máximo ${max} CNPJs por chamada.`,
    });
  }
}

/** Registers many companies from their CNPJ, one by one: a bad row never stops the others. */
@Injectable()
export class CompanyBatchService {
  constructor(
    private readonly companies: CompanyService,
    private readonly registry: SimplesRegistryPort,
    private readonly certificates: CertificateService,
  ) {}

  async create(
    items: CompanyBatchItem[],
    certificateId: string | undefined,
    tenantId: string,
    environment: ExecutionEnvironment,
    declaredBy: string | null,
  ): Promise<CompanyBatchResult> {
    if (items.length > COMPANY_BATCH_MAX_ITEMS)
      throw new BatchTooLargeError(COMPANY_BATCH_MAX_ITEMS);
    // Before anything is created: a refused certificate refuses the whole call.
    if (certificateId)
      await this.certificates.assertSharedCertificateUsable(
        certificateId,
        tenantId,
        environment,
      );

    const results: CompanyBatchItemResult[] = [];
    let quotaStopped = false;
    for (const item of items) {
      const cnpj = normalizeCnpj(item.cnpj);
      if (quotaStopped) {
        results.push(quotaResult(cnpj));
        continue;
      }
      const result = await this.createOne(
        item,
        cnpj,
        certificateId,
        tenantId,
        environment,
        declaredBy,
      );
      if (result.code === 'QUOTA_EXCEEDED') quotaStopped = true;
      results.push(result);
    }
    return {
      results,
      created: results.filter((r) => r.status === 'created').length,
      exists: results.filter((r) => r.status === 'exists').length,
      errors: results.filter((r) => r.status === 'error').length,
    };
  }

  private async createOne(
    item: CompanyBatchItem,
    cnpj: string,
    certificateId: string | undefined,
    tenantId: string,
    environment: ExecutionEnvironment,
    declaredBy: string | null,
  ): Promise<CompanyBatchItemResult> {
    if (!isValidCnpj(cnpj))
      return fail(cnpj, 'CNPJ_INVALID', 'O CNPJ não é válido.');
    try {
      if (await this.companies.existsByTaxId(cnpj, tenantId, environment))
        return { cnpj, status: 'exists' };

      const lookup = await this.registry.lookupProfile(cnpj);
      if (lookup.status === 'not_found')
        return fail(
          cnpj,
          'CNPJ_NOT_FOUND',
          'A consulta pública não conhece este CNPJ.',
        );
      if (lookup.status === 'unavailable')
        return fail(
          cnpj,
          'CNPJ_LOOKUP_UNAVAILABLE',
          'A consulta pública de CNPJ não respondeu. Tente de novo.',
        );
      const profile = lookup.profile;
      if (!profile.active)
        return fail(
          cnpj,
          'CNPJ_INACTIVE',
          'O CNPJ não está ativo na Receita Federal.',
        );
      const regime = item.regime ?? regimeFromProfile(profile);
      if (!regime)
        return fail(
          cnpj,
          'REGIME_REQUIRED',
          'Não foi possível descobrir o regime tributário. Informe o regime deste CNPJ.',
        );
      if (profile.municipalityCode === null)
        return fail(
          cnpj,
          'MUNICIPALITY_UNKNOWN',
          'A consulta pública não trouxe o município. Cadastre a empresa pela tela.',
        );

      const company = await this.companies.create(
        toCreateInput(profile, cnpj, regime, item.aliquota),
        tenantId,
        environment,
        declaredBy,
      );

      if (certificateId)
        try {
          await this.certificates.assignToCompany(
            company.id,
            certificateId,
            tenantId,
            environment,
          );
        } catch {
          return {
            ...fail(
              cnpj,
              'CERTIFICATE_LINK_FAILED',
              'A empresa foi criada, mas não foi possível ligá-la ao certificado.',
            ),
            companyId: company.id,
          };
        }
      return { cnpj, status: 'created', companyId: company.id };
    } catch (error) {
      return failFrom(cnpj, error);
    }
  }
}

function regimeFromProfile(profile: CnpjProfile): TaxRegime | null {
  if (profile.mei === true) return 'MEI';
  if (profile.simples === true) return 'Simples Nacional';
  return null;
}

function toCreateInput(
  profile: CnpjProfile,
  cnpj: string,
  regime: TaxRegime,
  aliquota: string | undefined,
): CreateCompanyInput {
  const input: CreateCompanyInput = {
    legalName: profile.legalName,
    taxId: cnpj,
    taxRegime: regime,
    municipalityCode: profile.municipalityCode ?? undefined,
  };
  if (profile.tradeName) input.tradeName = profile.tradeName;
  if (profile.openingDate) input.openingDate = profile.openingDate;
  if (aliquota !== undefined) input.simplesRate = aliquota;
  const a = profile.address;
  if (a.street || a.city || a.zip)
    input.address = {
      street: a.street,
      number: a.number,
      complement: a.complement || undefined,
      district: a.district,
      city: a.city,
      state: a.state,
      zip: a.zip,
    };
  return input;
}

function fail(
  cnpj: string,
  code: string,
  message: string,
): CompanyBatchItemResult {
  return { cnpj, status: 'error', code, message };
}

function quotaResult(cnpj: string): CompanyBatchItemResult {
  return fail(
    cnpj,
    'QUOTA_EXCEEDED',
    'O limite de empresas do plano foi atingido. Esta empresa não foi cadastrada.',
  );
}

function failFrom(cnpj: string, error: unknown): CompanyBatchItemResult {
  if (error instanceof CompanyAlreadyExistsError)
    return { cnpj, status: 'exists' };
  if (error instanceof QuotaExceededError) return quotaResult(cnpj);
  if (error instanceof TaxRegimeNotSupportedError)
    return fail(
      cnpj,
      'TAX_REGIME_NOT_SUPPORTED',
      'Este regime tributário ainda não é aceito para NFS-e.',
    );
  if (error instanceof FiscalValidationError) {
    const code = error.issues.some((i) => i.field === 'simplesRate')
      ? 'SIMPLES_RATE_REQUIRED'
      : 'INVALID_DATA';
    return fail(
      cnpj,
      code,
      code === 'SIMPLES_RATE_REQUIRED'
        ? 'Empresa do Simples Nacional: informe a alíquota (aliquota).'
        : error.message,
    );
  }
  return fail(cnpj, 'COMPANY_CREATE_FAILED', 'Não foi possível cadastrar.');
}
