import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { CursorQuery } from '@/shared/http/pagination';
import { NFCE_CONTINGENCY_DEADLINE_MS } from '@/modules/nfce/domain/contingency';
import type { NfeDocument } from '../domain/nfe-document';
import { nfeLifecycle } from '../domain/nfe-lifecycle';
import { NFE_STATUSES, type NfeStatus } from '../domain/nfe-status';
import { toNfeHttpError, type NfeHttpError } from './nfe-error-http';

export class ListNfeQuery extends CursorQuery {
  @ApiPropertyOptional({ format: 'uuid', description: 'Only this company.' })
  @IsOptional()
  @IsUUID()
  companyId?: string;

  @ApiPropertyOptional({ enum: NFE_STATUSES, description: 'Only this state.' })
  @IsOptional()
  @IsIn(NFE_STATUSES)
  status?: NfeStatus;

  @ApiPropertyOptional({
    maxLength: 255,
    description:
      'Only notes with this externalId (your own reference), exact match. It is not unique: more than one note can share it.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  externalId?: string;
}

/** `POST /v1/invoices` (`type: nfe`) and `PUT /v1/invoices/{id}`: the id to follow and where the note is now. */
export interface NfeAcceptedResponse {
  id: string;
  status: NfeStatus;
  replayed?: true;
}

/**
 * The NF-e as the API shows it. The signed XML and the protocol XML are not here (they are files:
 * a later PR serves them); neither is any log of the SEFAZ answer.
 */
export function toNfeResponse(doc: NfeDocument) {
  const s = doc.toSnapshot();
  const error = toNfeHttpError(s);
  const lastError: NfeHttpError | null = error ? error.error : null;
  const lifecycle = nfeLifecycle(s);
  return {
    type: s.model === 65 ? ('nfce' as const) : ('nfe' as const),
    id: s.id,
    companyId: s.companyId,
    environment: s.environment,
    model: s.model,
    status: s.status,
    series: s.series,
    number: s.number,
    accessKey: s.accessKey,
    issuedAt: s.issuedAt,
    authorizedAt: s.authorizedAt,
    protocol: s.protocol,
    cStat: s.cStat,
    xMotivo: s.xMotivo,
    cancelReason: s.cancelReason,
    cancelRequestedAt: s.cancelRequestedAt,
    natOp: s.natOp,
    indPres: s.indPres,
    // NF-e only: the marketplace of a non-presential sale (`indIntermed` 1); null otherwise.
    intermediary:
      s.intermediary?.indIntermed === 1
        ? { cnpj: s.intermediary.cnpj, id: s.intermediary.idCadIntTran }
        : null,
    recipient: s.recipient,
    items: s.items.map((item) => ({
      nItem: item.nItem,
      code: item.code,
      gtin: item.gtin,
      description: item.description,
      ncm: item.ncm,
      cest: item.cest,
      cfop: item.cfop,
      unit: item.unit,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      total: item.total,
      discount: item.discount,
      freight: item.freight,
      insurance: item.insurance,
      other: item.other,
      tax: item.tax,
      fiscal: item.calc,
    })),
    totals: s.totals,
    payment: s.payment,
    additionalInfo: s.additionalInfo,
    externalId: s.externalId,
    documentsReady: s.documentsReadyAt !== null,
    documentsReadyAt: s.documentsReadyAt,
    documentsStatus: lifecycle.documentsStatus,
    stage: lifecycle.stage,
    emailStatus: s.emailStatus,
    emailSentAt: s.emailSentAt,
    attempt: s.attempt,
    lastError,
    nextCheckAt: s.nextCheckAt,
    // NFC-e only (`infNFeSupl`); the NF-e answer has no such fields.
    ...(s.model === 65
      ? {
          qrCode: s.qrCode,
          urlChave: s.urlChave,
          contingencyAt: s.contingencyAt,
          contingencyReason: s.contingencyReason,
          contingencyDeadlineAt: s.contingencyAt
            ? new Date(s.contingencyAt.getTime() + NFCE_CONTINGENCY_DEADLINE_MS)
            : null,
        }
      : {
          modFrete: s.transport.modFrete,
          // NF-e only: 1 normal, 6 or 7 when it was issued through the SVC (`dhCont` and `xJust`).
          emissionType: s.tpEmis,
          contingencyAt: s.contingencyAt,
          contingencyReason: s.contingencyReason,
        }),
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
  };
}

export type NfeResponse = ReturnType<typeof toNfeResponse>;
