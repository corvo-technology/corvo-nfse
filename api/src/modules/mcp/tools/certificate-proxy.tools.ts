import { plainToInstance } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
  validate,
} from 'class-validator';
import type { AuthContext } from '@/modules/auth/auth-context';
import { executionEnvironment } from '@/modules/auth/execution-environment.guard';
import type {
  CertificateService,
  ProxyCertificateView,
} from '@/modules/certificate/application/certificate.service';
import { decodePfx, toSafeError } from './certificate-upload.tool';
import { safeHolderName } from './company-certificate-view';
import { CONFIRM_NOTE, CONFIRM_PROPERTY, previewResult } from './confirmation';
import { invalidInput } from './tool-input-errors';

/** Public view of an office certificate: the holder's name only, never the CPF/CNPJ or the subject. */
function toPublicProxyCertificate(view: ProxyCertificateView) {
  const now = Date.now();
  return {
    id: view.id,
    holder_name: safeHolderName(view.holderName),
    holder_kind: view.holderKind,
    valid_from: view.validFrom.toISOString(),
    valid_until: view.validUntil.toISOString(),
    status: view.status,
    expired: view.status === 'expired' || view.validUntil.getTime() < now,
    companies_count: view.companiesCount,
  };
}

// ─── certificate_list ───────────────────────────────────────────────────────

export const CERTIFICATE_LIST_TOOL = {
  name: 'certificate_list',
  description:
    'List the office (procurator) certificates of the workspace in the connected environment: holder name, validity, status and how many companies issue with each one. Use it to find the certificate_id to pass to company_create, company_update, company_create_batch or certificate_replace. It never returns the holder CPF/CNPJ, the file or the password. Needs the office mode on.',
  inputSchema: {
    type: 'object',
    properties: {
      limit: { type: 'number', default: 50, minimum: 1, maximum: 100 },
      cursor: {
        type: 'string',
        description: 'Pagination cursor from previous response',
      },
    },
  },
} as const;

class CertificateListInput {
  @IsOptional() @IsInt() @Min(1) @Max(100) limit?: number;
  @IsOptional() @IsString() cursor?: string;
}

export function createCertificateListHandler(
  certificates: Pick<CertificateService, 'listProxy'>,
) {
  return async function certificateListHandler(
    rawParams: unknown,
    ctx: AuthContext,
  ) {
    const params = plainToInstance(
      CertificateListInput,
      (rawParams ?? {}) as Record<string, unknown>,
    );
    const errors = await validate(params);
    if (errors.length > 0) throw invalidInput(errors);
    try {
      const page = await certificates.listProxy(
        ctx.activeTenantId,
        executionEnvironment(ctx),
        { limit: params.limit ?? 50, cursor: params.cursor },
      );
      return {
        certificates: page.data.map(toPublicProxyCertificate),
        next_cursor: page.pagination.nextCursor,
      };
    } catch (error) {
      throw toSafeError(error);
    }
  };
}

// ─── certificate_replace ────────────────────────────────────────────────────

export const CERTIFICATE_REPLACE_TOOL = {
  name: 'certificate_replace',
  description:
    "Replace an office (procurator) certificate with a new file (for example when it is about to expire). Every company that issues with the old certificate moves to the new one in a single step and the old one is revoked: it cannot be undone. The password comes from the agent's secret vault; Corvo stores both encrypted and never returns them. If the holder is another person, the procurations must exist for the new holder: say it to the user. Needs the office mode on." +
    CONFIRM_NOTE,
  inputSchema: {
    type: 'object',
    properties: {
      certificate_id: {
        type: 'string',
        description:
          'UUID of the certificate to replace (see certificate_list).',
      },
      pfx_base64: {
        type: 'string',
        description:
          'The new .pfx/.p12 file encoded in base64 (up to 50 KB decoded). A data:...;base64, prefix and line breaks are accepted.',
      },
      password: {
        type: 'string',
        description: 'Password of the new certificate file.',
      },
      confirm: CONFIRM_PROPERTY,
    },
    required: ['certificate_id', 'pfx_base64', 'password'],
  },
} as const;

class CertificateReplaceInput {
  @IsUUID() certificate_id!: string;
  @IsString() @IsNotEmpty() pfx_base64!: string;
  @IsString() @IsNotEmpty() password!: string;
  @IsOptional() @IsBoolean() confirm?: boolean;
}

export function createCertificateReplaceHandler(
  certificates: Pick<CertificateService, 'getProxy' | 'replaceProxy'>,
) {
  return async function certificateReplaceHandler(
    rawParams: unknown,
    ctx: AuthContext,
  ) {
    const params = plainToInstance(
      CertificateReplaceInput,
      (rawParams && typeof rawParams === 'object' ? rawParams : {}) as Record<
        string,
        unknown
      >,
    );
    const errors = await validate(params);
    if (errors.length > 0) {
      // Names only the fields: a value (password, file) must never be echoed.
      const fields = errors.map((error) => error.property).join(', ');
      throw new Error(
        `Invalid input: ${fields}. Required: certificate_id (UUID), pfx_base64, password.`,
      );
    }
    try {
      const environment = executionEnvironment(ctx);
      // Decoded first: a bad file is refused in the preview too.
      const file = decodePfx(params.pfx_base64);
      const current = await certificates.getProxy(
        params.certificate_id,
        ctx.activeTenantId,
        environment,
      );
      if (params.confirm !== true) {
        return previewResult({
          action: 'certificate_replace',
          certificate: toPublicProxyCertificate(current),
          companies_that_change: current.companiesCount,
          effect: `The ${current.companiesCount} company(ies) that issue with this certificate move to the new file and the old certificate is revoked. The new file and its password are only checked when you confirm.`,
        });
      }
      const result = await certificates.replaceProxy(
        params.certificate_id,
        ctx.activeTenantId,
        environment,
        file,
        params.password,
      );
      return {
        status: 'done',
        done: true,
        certificate: toPublicProxyCertificate(result.certificate),
        moved_companies: result.movedCompanies,
        holder_changed: result.holderChanged,
        message: result.holderChanged
          ? 'Certificado trocado. O titular é outro: confirme que as procurações existem para o novo titular.'
          : 'Certificado trocado.',
      };
    } catch (error) {
      throw toSafeError(error);
    }
  };
}
