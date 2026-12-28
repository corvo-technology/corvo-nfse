import { Injectable } from '@nestjs/common';
import { DataSource, In } from 'typeorm';
import { runWithTenant } from '@/infra/persistence/typeorm/tenant-context.storage';
import { requireTenantId } from '@/infra/persistence/typeorm/tenant-scope';
import { TypeOrmTransactionContext } from '@/infra/persistence/typeorm/typeorm-transaction-context';
import { CreditTransactionOrmEntity } from '@/modules/credits/infra/credit-transaction.orm-entity';
import { InvoiceOrmEntity } from '@/modules/invoice/infra/invoice.orm-entity';
import { NfeDocumentOrmEntity } from '@/modules/nfe/infra/nfe-document.orm-entity';
import { queryCursorPage } from '@/shared/http/keyset-pagination';
import type { CursorPage, CursorQuery } from '@/shared/http/pagination';
import type {
  UsageEntry,
  UsageEntryDocumentType,
  UsageEntryFilter,
} from '../domain/usage-entries';
import { PAYER_DEBIT_DESCRIPTION } from './typeorm-billing.repository';

type Row = CreditTransactionOrmEntity;
/** The columns that say which document a ledger row is about. */
type Reference = Pick<
  Row,
  | 'reservedInvoiceId'
  | 'reservedNfeDocumentId'
  | 'reservedDocumentType'
  | 'description'
>;
type Document = NonNullable<UsageEntry['document']>;
/** Which kinds of document the person may open: the others come without id and customer. */
export type VisibleDocuments = { nfse: boolean; nfe: boolean };

const FILTER_TYPES: Record<UsageEntryFilter, string> = {
  used: 'invoice_authorized',
  returned: 'invoice_rejected',
  purchased: 'purchase',
};
const MONTH_START =
  "CAST(:monthStart AS timestamp) AT TIME ZONE 'America/Sao_Paulo'";
const NEXT_MONTH_START =
  "(CAST(:monthStart AS timestamp) + interval '1 month') AT TIME ZONE 'America/Sao_Paulo'";

/** `debit` is the row that spent: the row itself, or the one a give-back undoes. */
function balanceOf(row: Row, debit: Row): UsageEntry['balance'] {
  if (row.source === 'shared') return 'shared';
  if (row.source === 'avulso' || row.source === 'bonus') return 'avulso';
  return debit.noteBucket === 'pack' ? 'pack' : 'plan';
}

function kindOf(row: Row, debit: Row): UsageEntry['kind'] {
  const other = debit.description === PAYER_DEBIT_DESCRIPTION;
  if (row.packUnits != null) return 'pack';
  switch (row.type) {
    case 'invoice_authorized':
      return other ? 'other_workspace' : 'note';
    case 'invoice_rejected':
      return other ? 'other_workspace_returned' : 'returned';
    case 'purchase':
      return 'purchase';
    case 'bonus':
      return 'courtesy';
    case 'adjustment':
      return 'adjustment';
    default:
      return 'other';
  }
}

/** The payment reference is `<provider>:<id>`. */
function paymentOf(row: Row): UsageEntry['payment'] {
  const provider = row.stripeSessionId?.split(':')[0];
  const method =
    provider === 'woovi' ? 'pix' : provider === 'stripe' ? 'card' : null;
  return { method, amount_cents: row.amountBrlCents ?? null };
}

/**
 * Only the workspace's own ledger is read. A payer's rows for other workspaces carry no document,
 * so nothing about their notes or customers can come out of here.
 */
@Injectable()
export class UsageEntriesQuery {
  constructor(
    private readonly database: DataSource,
    private readonly context: TypeOrmTransactionContext,
  ) {}

  private get manager() {
    return this.context.getManager() ?? this.database.manager;
  }

  page(
    tenantId: string,
    query: CursorQuery & { month: string; kind?: UsageEntryFilter },
    visible: VisibleDocuments,
  ): Promise<CursorPage<UsageEntry>> {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      const rows = this.manager
        .getRepository(CreditTransactionOrmEntity)
        .createQueryBuilder('tx')
        .where('tx.tenant_id = :tenantId', { tenantId })
        .andWhere(
          `tx.created_at >= ${MONTH_START} AND tx.created_at < ${NEXT_MONTH_START}`,
          { monthStart: `${query.month}-01` },
        );
      if (query.kind)
        rows.andWhere('tx.type = :type', { type: FILTER_TYPES[query.kind] });
      const page = await queryCursorPage(
        rows,
        query,
        ['usage-entries', tenantId, query.month, query.kind ?? null],
        (row) => row,
      );
      const present = await this.presenter(tenantId, page.data, visible);
      return page.map(present);
    });
  }

  /** Loads what the page's rows point to, in one query per table. */
  private async presenter(
    tenantId: string,
    rows: Row[],
    visible: VisibleDocuments,
  ): Promise<(row: Row) => UsageEntry> {
    const repository = this.manager.getRepository(CreditTransactionOrmEntity);
    // A give-back row has no document of its own: it points to the debit it undoes.
    const relatedIds = rows
      .filter((row) => row.type === 'invoice_rejected')
      .flatMap((row) => row.relatedTransactionId ?? []);
    const debits = new Map(
      relatedIds.length
        ? (await repository.findBy({ tenantId, id: In(relatedIds) })).map(
            (debit) => [debit.id, debit],
          )
        : [],
    );
    const openers = await this.packOpeners(
      tenantId,
      rows.filter((row) => row.packUnits != null).map((row) => row.id),
    );
    const documents = await this.documents(
      tenantId,
      [...rows, ...debits.values(), ...openers.values()],
      visible,
    );
    const documentOf = (ref: Reference): Document | null => {
      const id = ref.reservedInvoiceId ?? ref.reservedNfeDocumentId;
      if (!id) return null;
      return (
        documents.get(id) ?? {
          type: ref.reservedDocumentType as UsageEntryDocumentType,
          id: null,
          number: null,
          customer_name: null,
          status: null,
        }
      );
    };

    return (row) => {
      const debit =
        row.type === 'invoice_rejected'
          ? (debits.get(row.relatedTransactionId!) ?? row)
          : row;
      const kind = kindOf(row, debit);
      const balance = balanceOf(row, debit);
      return {
        id: row.id,
        kind,
        document: documentOf(openers.get(row.id) ?? debit),
        balance,
        unit: balance === 'avulso' ? 'avulso' : 'note',
        quantity: row.amount,
        payment: kind === 'purchase' ? paymentOf(row) : null,
        created_at: row.createdAt.toISOString(),
      };
    };
  }

  /**
   * A pack has no link to the note that opened it: it is the first pack note written after it,
   * both under the same billing lock.
   */
  private async packOpeners(
    tenantId: string,
    packIds: string[],
  ): Promise<Map<string, Reference>> {
    if (!packIds.length) return new Map();
    const table = this.database.getMetadata(
      CreditTransactionOrmEntity,
    ).tablePath;
    const rows = await this.manager.query<
      Array<Reference & { packId: string }>
    >(
      `SELECT p.id AS "packId", n.*
         FROM ${table} p
        CROSS JOIN LATERAL (
          SELECT reserved_invoice_id AS "reservedInvoiceId",
                 reserved_nfe_document_id AS "reservedNfeDocumentId",
                 reserved_document_type AS "reservedDocumentType",
                 description
            FROM ${table}
           WHERE tenant_id = $1 AND note_bucket = 'pack'
             AND type = 'invoice_authorized' AND created_at >= p.created_at
           ORDER BY created_at, id
           LIMIT 1) n
        WHERE p.tenant_id = $1 AND p.id = ANY($2::uuid[])`,
      [tenantId, packIds],
    );
    return new Map(rows.map((row) => [row.packId, row]));
  }

  private async documents(
    tenantId: string,
    refs: Reference[],
    visible: VisibleDocuments,
  ): Promise<Map<string, Document>> {
    const invoiceIds = refs.flatMap((ref) => ref.reservedInvoiceId ?? []);
    const nfeIds = refs.flatMap((ref) => ref.reservedNfeDocumentId ?? []);
    const found = new Map<string, Document>();
    const add = (
      id: string,
      type: UsageEntryDocumentType,
      allowed: boolean,
      number: number | string | null | undefined,
      name: unknown,
      status: string,
    ) =>
      found.set(id, {
        type,
        id: allowed ? id : null,
        number: number == null ? null : String(number),
        customer_name: allowed && typeof name === 'string' ? name : null,
        status,
      });
    if (invoiceIds.length)
      for (const invoice of await this.manager
        .getRepository(InvoiceOrmEntity)
        .find({
          select: {
            id: true,
            nfseNumber: true,
            customerSnapshot: true,
            status: true,
          },
          where: { tenantId, id: In(invoiceIds) },
        }))
        add(
          invoice.id,
          'nfse',
          visible.nfse,
          invoice.nfseNumber,
          invoice.customerSnapshot?.name,
          invoice.status,
        );
    if (nfeIds.length)
      for (const document of await this.manager
        .getRepository(NfeDocumentOrmEntity)
        .find({
          select: {
            id: true,
            model: true,
            number: true,
            recipient: true,
            status: true,
          },
          where: { tenantId, id: In(nfeIds) },
        }))
        add(
          document.id,
          document.model === 65 ? 'nfce' : 'nfe',
          visible.nfe,
          document.number,
          document.recipient?.name,
          document.status,
        );
    return found;
  }
}
