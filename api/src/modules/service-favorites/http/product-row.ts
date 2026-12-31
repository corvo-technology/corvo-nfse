import { BadRequestException } from '@nestjs/common';
import { validateDto } from '@/shared/http/validate-dto';
import { publicErrorCode } from '@/shared/http/api-error';
import type { ProductBatchRow } from '../application/service-favorites.service';
import { ProductBatchItemDto } from './service-favorites.dto';

interface Issue {
  field?: string;
  code: string;
  message: string;
}

/** Validates one item of a batch with the rules of the global pipe, without failing the call. */
export async function toProductRow(value: unknown): Promise<ProductBatchRow> {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return {
      errors: [{ code: 'ERROR_VALIDATION', message: 'Item must be an object' }],
    };
  try {
    const dto = await validateDto(ProductBatchItemDto, value);
    return {
      input: {
        kind: 'product',
        label: dto.description,
        description: dto.description,
        ncm: dto.ncm,
        unitPrice: dto.unitPrice,
        // Undefined keeps what is saved; a code cleared with null is ''.
        code: dto.code === null ? '' : dto.code,
        gtin: dto.gtin,
        cest: dto.cest,
        cfop: dto.cfop,
        cfopInterstate: dto.cfopInterstate,
        unit: dto.unit === null ? 'UN' : dto.unit,
        csosn: dto.csosn,
        origin: dto.origin,
      },
    };
  } catch (error) {
    if (!(error instanceof BadRequestException)) throw error;
    const { details } = error.getResponse() as { details: Issue[] };
    return {
      errors: details.map((issue) => ({
        field: issue.field,
        code: publicErrorCode(issue.code, 'ERROR_INVALID'),
        message: issue.message,
      })),
    };
  }
}
