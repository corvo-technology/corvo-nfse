import { HttpException } from '@nestjs/common';
import { formatCnpj } from '@/shared/fiscal/cnpj';
import { plainToInstance } from 'class-transformer';
import { IsNotEmpty, IsOptional, IsString, validate } from 'class-validator';
import type { AuthContext } from '@/modules/auth/auth-context';
import { executionEnvironment } from '@/modules/auth/execution-environment.guard';
import type { CertificateService } from '@/modules/certificate/application/certificate.service';
import {
  CertificateExpiredError,
  CertificateInvalidError,
  CertificateTaxIdMismatchError,
} from '@/modules/certificate/domain/errors';
import type { CompanyService } from '@/modules/company/application/company.service';
import { CompanyNotFoundError } from '@/modules/company/domain/errors';
import { ProxyModeDisabledError } from '@/modules/certificate/domain/proxy-errors';
import { safeHolderName } from './company-certificate-view';
import {
  CONFIRMATION_PROPERTIES,
  previewResult,
  type PreviewResult,
} from './confirmation';
import { compact } from './emission-preview';
import { explainProxyError } from './proxy-tool-errors';
import { McpToolError } from './tool-error';

export const MAX_PFX_BYTES = 50 * 1024;
export const MAX_PFX_BASE64_CHARS = 70_000;

export const CERTIFICATE_UPLOAD_TOOL = {
  name: 'certificate_upload',
  description:
    "Upload the A1 digital certificate (.pfx/.p12, base64) and its password for a company that already exists in the connected environment. The password comes from the agent's secret vault: never ask the user to paste it in chat if you can avoid it. Corvo stores both encrypted and never returns them. Replaces the company's previous certificate. Afterwards call company_fiscal_status to confirm the company is ready. Office mode (accounting offices): leave tax_id out to upload a PROCURATOR certificate that serves many companies instead (it is not tied to one CNPJ); it needs the office mode on, and when it is off the answer explains it and says to use workspace_settings_update first. The procurator certificate only issues NFS-e; NF-e and NFC-e need the company's own certificate (send it with tax_id). Then point companies at it with company_create / company_update / company_create_batch (certificate_id from certificate_list). In a live (production) connection, REPLACING the certificate a company already has needs a confirmation: nothing is saved on the first call, which returns a preview and a confirmation_token to show to the user; after they agree call again with the same arguments plus confirm: true and that token. The first certificate of a company, and any call of a test connection, are saved directly.",
  inputSchema: {
    type: 'object',
    properties: {
      tax_id: {
        type: 'string',
        description:
          'CNPJ of the company. Leave it out to upload an office (procurator) certificate.',
      },
      pfx_base64: {
        type: 'string',
        description:
          'The .pfx/.p12 file encoded in base64 (up to 50 KB decoded). A data:...;base64, prefix and line breaks are accepted.',
      },
      password: {
        type: 'string',
        description: 'Password of the certificate file.',
      },
      ...CONFIRMATION_PROPERTIES,
    },
    required: ['pfx_base64', 'password'],
  },
} as const;

class CertificateUploadInput {
  @IsOptional() @IsString() @IsNotEmpty() tax_id?: string;
  @IsString() @IsNotEmpty() pfx_base64!: string;
  @IsString() @IsNotEmpty() password!: string;
}

/** Message that is safe to show: fixed text or public data only. Raised before saving. */
export class CertificateToolError extends Error {}

const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;
const DATA_URL_PREFIX = /^data:[^,]*;base64,/i;

function formatDate(date: Date): string {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
  }).format(date);
}

export function holderOf(subject: string): string {
  const cn = /(?:^|,\s*)CN=([^,]+)/i.exec(subject);
  return (cn?.[1] ?? subject).trim();
}

export function decodePfx(raw: string): Buffer {
  const text = raw.trim().replace(DATA_URL_PREFIX, '').replace(/\s+/g, '');
  if (text.length > MAX_PFX_BASE64_CHARS) {
    throw new CertificateToolError('O arquivo tem mais de 50 KB.');
  }
  if (!BASE64_PATTERN.test(text)) {
    throw new CertificateToolError(
      'O arquivo do certificado não está em base64.',
    );
  }
  const bytes = Buffer.from(text, 'base64');
  if (bytes.length > MAX_PFX_BYTES) {
    throw new CertificateToolError('O arquivo tem mais de 50 KB.');
  }
  return bytes;
}

export function toSafeError(error: unknown): Error {
  if (error instanceof HttpException) {
    // An HTTP refusal with a code (status below 500) goes out as the code, its message and a fixed
    // hint. Any other HTTP error, with no code or a server error, is not forwarded: it ends in the
    // generic message below.
    const explained = explainProxyError(error);
    if (explained !== error) return explained;
  }
  if (error instanceof CertificateToolError)
    return new McpToolError(error.message, { nothingDone: true });
  if (error instanceof CertificateInvalidError) {
    return new McpToolError('Senha errada ou arquivo inválido.', {
      nothingDone: true,
    });
  }
  if (error instanceof CertificateExpiredError) {
    return new McpToolError(
      `Certificado vencido em ${formatDate(error.validUntil)}.`,
      { nothingDone: true },
    );
  }
  if (error instanceof CertificateTaxIdMismatchError) {
    const details = error.safeDetails;
    return new McpToolError(
      details
        ? `O CNPJ do certificado é ${formatCnpj(details.certificateTaxId)}, o da empresa é ${formatCnpj(details.companyTaxId)}.`
        : 'O CNPJ do certificado é diferente do CNPJ da empresa.',
      { nothingDone: true },
    );
  }
  if (error instanceof CompanyNotFoundError) {
    return new McpToolError(
      'Empresa não encontrada neste ambiente. Cadastre com company_create antes de enviar o certificado.',
    );
  }
  // Never forward the raw error: libraries may echo the password in it.
  return new McpToolError(
    'Não foi possível salvar o certificado. Tente de novo.',
  );
}

/** The company of a `tax_id` and the certificate it issues with now, if any. */
async function currentCertificate(
  companies: Pick<CompanyService, 'findByTaxId'>,
  certificates: Pick<CertificateService, 'listByCompany'>,
  taxId: string,
  ctx: AuthContext,
) {
  const environment = executionEnvironment(ctx);
  const company = await companies.findByTaxId(taxId, ctx.tenantId, environment);
  const [current] = await certificates.listByCompany(
    company.id,
    ctx.tenantId,
    environment,
  );
  return { company, current };
}

/** A live upload needs a confirmation only when it replaces the certificate of a company. */
export function certificateUploadNeedsConfirmation(
  companies: Pick<CompanyService, 'findByTaxId'>,
  certificates: Pick<CertificateService, 'listByCompany'>,
) {
  return async (rawParams: unknown, ctx: AuthContext): Promise<boolean> => {
    const taxId = (rawParams as { tax_id?: unknown }).tax_id;
    // Without a company nothing is replaced; anything else is refused by the handler.
    if (typeof taxId !== 'string' || taxId === '') return false;
    try {
      const found = await currentCertificate(
        companies,
        certificates,
        taxId,
        ctx,
      );
      return found.current !== undefined;
    } catch (error) {
      throw toSafeError(error);
    }
  };
}

export function createCertificateUploadHandler(
  companies: Pick<CompanyService, 'findByTaxId'>,
  certificates: Pick<
    CertificateService,
    'upload' | 'listByCompany' | 'uploadProxy'
  >,
) {
  return async function certificateUploadHandler(
    rawParams: unknown,
    ctx: AuthContext,
  ): Promise<
    | PreviewResult<object>
    | {
        tax_id: string;
        holder: string;
        valid_until: string;
        environment: 'test' | 'live';
        replaced: boolean;
        message: string;
      }
    | {
        scope: 'workspace';
        certificate_id: string;
        holder_name: string;
        valid_until: string;
        environment: 'test' | 'live';
        message: string;
      }
  > {
    const params = plainToInstance(
      CertificateUploadInput,
      (rawParams && typeof rawParams === 'object' ? rawParams : {}) as Record<
        string,
        unknown
      >,
    );
    const errors = await validate(params);
    if (errors.length > 0) {
      // Names only the fields: a value (password, file) must never be echoed.
      const fields = errors.map((error) => error.property).join(', ');
      throw new McpToolError(
        `Invalid input: ${fields} must be a non-empty string. Required: pfx_base64, password (tax_id for a company certificate).`,
      );
    }
    try {
      const file = decodePfx(params.pfx_base64);
      const environment = executionEnvironment(ctx);
      if (!params.tax_id) {
        // No company: an office (procurator) certificate of the workspace.
        const proxy = await certificates
          .uploadProxy(ctx.activeTenantId, environment, file, params.password)
          .catch((error: unknown) => {
            // Most callers who left tax_id out meant the company's own certificate: say that first.
            if (error instanceof ProxyModeDisabledError)
              throw new CertificateToolError(
                'PROXY_MODE_DISABLED: Para o certificado da própria empresa, envie tax_id. Sem tax_id este envio é de um certificado de procurador, que só existe com o modo escritório ligado: para isso, ligue o modo com workspace_settings_update (proxy_mode: true), mostrando a prévia à pessoa antes do confirm.',
              );
            throw error;
          });
        return {
          scope: 'workspace',
          certificate_id: proxy.id,
          // Only the holder's name: the CPF/CNPJ of the holder never leaves.
          holder_name: safeHolderName(proxy.holderName),
          valid_until: proxy.validUntil.toISOString(),
          environment,
          message:
            'Salvo como certificado de procurador do workspace (não é de nenhuma empresa específica; para o certificado da própria empresa, envie com tax_id). Aponte as empresas para ele com certificate_id (company_create, company_update ou company_create_batch). Ele só emite NFS-e.',
        };
      }
      const { company, current } = await currentCertificate(
        companies,
        certificates,
        params.tax_id,
        ctx,
      );
      // Never the new file or its password: only what is there now.
      if (
        current &&
        environment === 'live' &&
        (rawParams as { confirm?: unknown }).confirm !== true
      )
        return previewResult(
          compact({
            action: 'certificate_replace_company',
            environment,
            company: {
              legal_name: company.legalName,
              tax_id: company.taxId,
            },
            current_certificate: {
              holder: safeHolderName(holderOf(current.subject)),
              valid_until: current.validUntil.toISOString(),
            },
            effect:
              'The file sent replaces the current certificate of this company.',
          }),
        );
      const certificate = await certificates.upload(
        company.id,
        ctx.tenantId,
        file,
        params.password,
        environment,
      );
      const replaced = current !== undefined;
      return {
        tax_id: company.taxId,
        holder: holderOf(certificate.subject),
        valid_until: certificate.validUntil.toISOString(),
        environment,
        replaced,
        message: replaced
          ? 'Certificado salvo. Ele substituiu o certificado anterior desta empresa.'
          : 'Certificado salvo.',
      };
    } catch (error) {
      throw toSafeError(error);
    }
  };
}
