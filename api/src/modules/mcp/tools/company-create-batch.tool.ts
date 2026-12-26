import { plainToInstance, Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateNested,
  validate,
} from 'class-validator';
import type { AuthContext } from '@/modules/auth/auth-context';
import { executionEnvironment } from '@/modules/auth/execution-environment.guard';
import {
  COMPANY_BATCH_MAX_ITEMS,
  type CompanyBatchItem,
  type CompanyBatchService,
} from '@/modules/company/application/company-batch.service';
import type { TaxRegime } from '@/modules/company/domain/company';
import {
  CONFIRM_NOTE,
  CONFIRMATION_PROPERTIES,
  previewResult,
} from './confirmation';
import { explainProxyError } from './proxy-tool-errors';
import { invalidInput } from './tool-input-errors';
import { McpToolError } from './tool-error';

export const COMPANY_CREATE_BATCH_TOOL = {
  name: 'company_create_batch',
  description:
    `Office mode: register many client companies at once from their CNPJ (at most ${COMPANY_BATCH_MAX_ITEMS} per call). The registration data comes from the public CNPJ registry; each row is handled on its own and answered as created, exists (already registered, skipped) or error, and a bad row never stops the others. Pass certificate_id (from certificate_list) so every company issues with the office's procurator certificate. A Simples Nacional company needs simples_rate (the effective DAS rate); without it the row is reported as an error. Needs the office mode on (otherwise PROXY_MODE_DISABLED: see workspace_settings_update). The preview checks every row (and looks it up in the public registry) without creating anything.` +
    CONFIRM_NOTE,
  inputSchema: {
    type: 'object',
    properties: {
      items: {
        type: 'array',
        minItems: 1,
        maxItems: COMPANY_BATCH_MAX_ITEMS,
        items: {
          type: 'object',
          properties: {
            cnpj: {
              type: 'string',
              description: 'CNPJ; punctuation is optional.',
            },
            tax_regime: {
              type: 'string',
              enum: ['mei', 'simple_national'],
              description:
                'Optional: taken from the public registry when left out; if the registry does not say, the row fails with REGIME_REQUIRED.',
            },
            simples_rate: {
              type: 'string',
              description:
                'Simples Nacional only: effective total rate (%) of the DAS, e.g. "6.54".',
            },
          },
          required: ['cnpj'],
        },
      },
      certificate_id: {
        type: 'string',
        description:
          'UUID of the office (procurator) certificate all the companies will issue with.',
      },
      ...CONFIRMATION_PROPERTIES,
    },
    required: ['items'],
  },
} as const;

class BatchRowInput {
  @IsString() @MaxLength(18) cnpj!: string;
  @IsOptional() @IsIn(['mei', 'simple_national']) tax_regime?:
    'mei' | 'simple_national';
  @IsOptional() @IsString() @MaxLength(6) simples_rate?: string;
}

class CompanyCreateBatchInput {
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => BatchRowInput)
  items!: BatchRowInput[];
  @IsOptional() @IsUUID() certificate_id?: string;
  @IsOptional() @IsBoolean() confirm?: boolean;
}

const REGIMES: Record<'mei' | 'simple_national', TaxRegime> = {
  mei: 'MEI',
  simple_national: 'Simples Nacional',
};

export interface CompanyCreateBatchDeps {
  batch: Pick<CompanyBatchService, 'preview' | 'create'>;
  /** Throws unless the member may see certificates (pointing companies to one needs it). */
  requireCertificateView: (ctx: AuthContext) => Promise<void>;
  /** false when the workspace already used its calls of the minute (each preview counts). */
  rateLimit: (tenantId: string) => Promise<boolean>;
}

export function createCompanyCreateBatchHandler(deps: CompanyCreateBatchDeps) {
  return async function companyCreateBatchHandler(
    rawParams: unknown,
    ctx: AuthContext,
  ) {
    const params = plainToInstance(
      CompanyCreateBatchInput,
      (rawParams ?? {}) as Record<string, unknown>,
    );
    const errors = await validate(params);
    if (errors.length > 0) throw invalidInput(errors);

    const items: CompanyBatchItem[] = params.items.map((row) => ({
      cnpj: row.cnpj,
      ...(row.tax_regime ? { regime: REGIMES[row.tax_regime] } : {}),
      ...(row.simples_rate ? { aliquota: row.simples_rate } : {}),
    }));
    const tenantId = ctx.activeTenantId;
    const environment = executionEnvironment(ctx);
    try {
      if (params.certificate_id) await deps.requireCertificateView(ctx);
      if (params.confirm !== true) {
        // Each preview looks up every CNPJ in the public registry: same limit as
        // POST /companies/batch, so a preview-confirm loop cannot be used to hammer it. A
        // confirmation makes the preview again, so it counts once, there.
        if (!(await deps.rateLimit(tenantId)))
          throw new McpToolError(
            'RATE_LIMITED: muitas chamadas de company_create_batch neste minuto (limite de 5 por minuto). Espere um minuto e tente de novo.',
            { nothingDone: true },
          );
        const preview = await deps.batch.preview(
          items,
          params.certificate_id,
          tenantId,
          environment,
        );
        return previewResult({
          action: 'company_create_batch',
          certificate_id: params.certificate_id ?? null,
          will_create: preview.willCreate,
          already_registered: preview.exists,
          with_error: preview.errors,
          rows: preview.rows.map((row) => ({
            cnpj: row.cnpj,
            status: row.status,
            ...(row.legalName ? { legal_name: row.legalName } : {}),
            ...(row.regime ? { tax_regime: row.regime } : {}),
            ...(row.code ? { code: row.code } : {}),
            ...(row.message ? { message: row.message } : {}),
          })),
        });
      }

      const result = await deps.batch.create(
        items,
        params.certificate_id,
        tenantId,
        environment,
        ctx.authUserId,
      );
      return {
        status: 'done',
        done: true,
        created: result.created,
        exists: result.exists,
        errors: result.errors,
        results: result.results.map((row) => ({
          cnpj: row.cnpj,
          status: row.status,
          ...(row.companyId ? { company_id: row.companyId } : {}),
          ...(row.code ? { code: row.code } : {}),
          ...(row.message ? { message: row.message } : {}),
        })),
        message:
          'Rows with an error were not registered; fix them and send only those again.',
      };
    } catch (error) {
      throw explainProxyError(error);
    }
  };
}
