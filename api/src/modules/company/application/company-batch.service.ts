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

/**
 * Registry lookups in flight at once. Done one by one, 100 CNPJs would pass the ~100 s the proxy
 * in front of the API waits for an answer; 5 at a time keeps the call well under it.
 */
export const COMPANY_BATCH_LOOKUP_CONCURRENCY = 5;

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

export interface CompanyBatchPreviewRow {
  cnpj: string;
  /** What `create` would do with the row, judged by the same checks and the same registry lookup. */
  status: 'will_create' | 'exists' | 'error';
  legalName?: string;
  regime?: TaxRegime;
  code?: string;
  message?: string;
}

export interface CompanyBatchPreview {
  rows: CompanyBatchPreviewRow[];
  willCreate: number;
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

  /** The checks that refuse the whole call, before any row is looked at. */
  private async assertBatchAllowed(
    items: CompanyBatchItem[],
    certificateId: string | undefined,
    tenantId: string,
    environment: ExecutionEnvironment,
  ): Promise<void> {
    // The batch is an office feature: it needs the mode on, with or without a certificate.
    await this.certificates.assertOfficeModeEnabled(tenantId);
    if (items.length > COMPANY_BATCH_MAX_ITEMS)
      throw new BatchTooLargeError(COMPANY_BATCH_MAX_ITEMS);
    // Before anything is created: a refused certificate refuses the whole call.
    if (certificateId)
      await this.certificates.assertSharedCertificateUsable(
        certificateId,
        tenantId,
        environment,
      );
  }

  /**
   * What `create` would do with each row, creating nothing: the same refusals of the whole call,
   * the same checks per row and the same public registry lookup. The plan limit is not simulated.
   */
  async preview(
    items: CompanyBatchItem[],
    certificateId: string | undefined,
    tenantId: string,
    environment: ExecutionEnvironment,
  ): Promise<CompanyBatchPreview> {
    await this.assertBatchAllowed(items, certificateId, tenantId, environment);
    const prepared = await mapWithConcurrency(
      items,
      COMPANY_BATCH_LOOKUP_CONCURRENCY,
      (item) => this.prepare(item, tenantId, environment),
    );
    const rows = items.map((item, index): CompanyBatchPreviewRow => {
      const cnpj = normalizeCnpj(item.cnpj);
      const step = prepared[index];
      if ('result' in step) {
        const { status, code, message } = step.result;
        return {
          cnpj,
          status: status === 'created' ? 'will_create' : status,
          ...(code ? { code } : {}),
          ...(message ? { message } : {}),
        };
      }
      // The registry data is fine; would `create` accept the row (the Simples rate, for one)?
      try {
        this.companies.assertCreatable(
          toCreateInput(step.profile, cnpj, step.regime, item.aliquota),
          environment,
        );
      } catch (error) {
        const { code, message } = failFrom(cnpj, error);
        return { cnpj, status: 'error', code, message };
      }
      return {
        cnpj,
        status: 'will_create',
        legalName: step.profile.legalName,
        regime: step.regime,
      };
    });
    return {
      rows,
      willCreate: rows.filter((r) => r.status === 'will_create').length,
      exists: rows.filter((r) => r.status === 'exists').length,
      errors: rows.filter((r) => r.status === 'error').length,
    };
  }

  async create(
    items: CompanyBatchItem[],
    certificateId: string | undefined,
    tenantId: string,
    environment: ExecutionEnvironment,
    declaredBy: string | null,
  ): Promise<CompanyBatchResult> {
    await this.assertBatchAllowed(items, certificateId, tenantId, environment);

    // Phase 1, a few at a time: the checks and the registry lookups (the slow part).
    const prepared = await mapWithConcurrency(
      items,
      COMPANY_BATCH_LOOKUP_CONCURRENCY,
      (item) => this.prepare(item, tenantId, environment),
    );

    // Phase 2, one by one and in order: creating, so the plan limit stops exactly at the right row.
    const results: CompanyBatchItemResult[] = [];
    let quotaStopped = false;
    for (const [index, item] of items.entries()) {
      const cnpj = normalizeCnpj(item.cnpj);
      if (quotaStopped) {
        results.push(quotaResult(cnpj));
        continue;
      }
      const step = prepared[index];
      if ('result' in step) {
        results.push(step.result);
        continue;
      }
      const result = await this.createOne(
        item,
        cnpj,
        step,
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

  /** Everything before creating: validity, existing company and the registry lookup. */
  private async prepare(
    item: CompanyBatchItem,
    tenantId: string,
    environment: ExecutionEnvironment,
  ): Promise<PreparedRow | { result: CompanyBatchItemResult }> {
    const cnpj = normalizeCnpj(item.cnpj);
    if (!isValidCnpj(cnpj))
      return { result: fail(cnpj, 'CNPJ_INVALID', 'O CNPJ não é válido.') };
    try {
      if (await this.companies.existsByTaxId(cnpj, tenantId, environment))
        return { result: { cnpj, status: 'exists' } };

      const lookup = await this.registry.lookupProfile(cnpj);
      if (lookup.status === 'not_found')
        return {
          result: fail(
            cnpj,
            'CNPJ_NOT_FOUND',
            'A consulta pública não conhece este CNPJ.',
          ),
        };
      if (lookup.status === 'unavailable')
        return {
          result: fail(
            cnpj,
            'CNPJ_LOOKUP_UNAVAILABLE',
            'A consulta pública de CNPJ não respondeu. Tente de novo.',
          ),
        };
      const profile = lookup.profile;
      if (!profile.active)
        return {
          result: fail(
            cnpj,
            'CNPJ_INACTIVE',
            'O CNPJ não está ativo na Receita Federal.',
          ),
        };
      const regime = item.regime ?? regimeFromProfile(profile);
      if (!regime)
        return {
          result: fail(
            cnpj,
            'REGIME_REQUIRED',
            'Não foi possível descobrir o regime tributário. Informe o regime deste CNPJ.',
          ),
        };
      if (profile.municipalityCode === null)
        return {
          result: fail(
            cnpj,
            'MUNICIPALITY_UNKNOWN',
            'A consulta pública não trouxe o município. Cadastre a empresa pela tela.',
          ),
        };
      return { profile, regime };
    } catch (error) {
      return { result: failFrom(cnpj, error) };
    }
  }

  private async createOne(
    item: CompanyBatchItem,
    cnpj: string,
    prepared: PreparedRow,
    certificateId: string | undefined,
    tenantId: string,
    environment: ExecutionEnvironment,
    declaredBy: string | null,
  ): Promise<CompanyBatchItemResult> {
    const { profile, regime } = prepared;
    try {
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

interface PreparedRow {
  profile: CnpjProfile;
  regime: TaxRegime;
}

/** `fn` over every item, at most `limit` at a time; the answers keep the order of the items. */
async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out: R[] = new Array<R>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next++;
      out[index] = await fn(items[index]);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, worker),
  );
  return out;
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
