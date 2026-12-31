import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';
import type { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity';
import { runWithTenant } from '@/infra/persistence/typeorm/tenant-context.storage';
import type {
  NormalizedCustomer,
  NormalizedOperation,
} from '../domain/connector';
import {
  parseSnapshot,
  type BlockReason,
  type FiscalStatus,
  type IntegrationOperation,
} from '../domain/integration-operation';
import {
  IIntegrationOperationRepository,
  type FrozenEmission,
} from '../domain/integration-operation.repository';
import { IntegrationOperationOrmEntity } from './integration-operation.orm-entity';

const rank = (column: string) =>
  `(CASE ${column} WHEN 'pending' THEN 0 WHEN 'paid' THEN 1 WHEN 'disputed' THEN 2 WHEN 'refunded' THEN 3 ELSE -1 END)`;

/**
 * The snapshot of a newer notice of the same state. On a product sale it keeps what the client
 * typed: the corrections, the e-mail choice and the buyer marked as confirmed. If the items changed,
 * the links (by item index) and the accepted difference no longer hold.
 */
const REFRESHED_SNAPSHOT = `(CASE
  WHEN op.note_type = 'nfe' THEN
    EXCLUDED.snapshot
    || (CASE WHEN op.snapshot->'productOverride' IS NULL THEN '{}'::jsonb
        ELSE jsonb_build_object('productOverride',
          CASE WHEN EXCLUDED.snapshot->'items' IS DISTINCT FROM op.snapshot->'items'
            THEN (op.snapshot->'productOverride') - 'items' - 'acceptedDifference'
            ELSE op.snapshot->'productOverride' END) END)
    || (CASE WHEN op.snapshot->'sendEmailOverride' IS NULL THEN '{}'::jsonb
        ELSE jsonb_build_object('sendEmailOverride', op.snapshot->'sendEmailOverride') END)
    || (CASE WHEN op.snapshot->'customerConfirmed' IS NULL THEN '{}'::jsonb
        ELSE jsonb_build_object(
          'customer', op.snapshot->'customer',
          'customerConfirmed', op.snapshot->'customerConfirmed') END)
  ELSE EXCLUDED.snapshot END)`;

/** The buyer a person typed, marked so a newer notice does not replace it. */
const TYPED_CUSTOMER = (snapshot: string) =>
  `jsonb_set(jsonb_set(${snapshot}, '{customer}', :customer::jsonb), '{customerConfirmed}', 'true'::jsonb)`;

@Injectable()
export class TypeOrmIntegrationOperationRepository extends IIntegrationOperationRepository {
  constructor(
    @InjectRepository(IntegrationOperationOrmEntity)
    private readonly repo: Repository<IntegrationOperationOrmEntity>,
  ) {
    super();
  }

  upsertFromNormalized(
    input: Parameters<
      IIntegrationOperationRepository['upsertFromNormalized']
    >[0],
  ): Promise<IntegrationOperation> {
    return runWithTenant(input.tenantId, async () => {
      const table = this.table();
      const rows: Array<Record<string, unknown>> = await this.repo.query(
        `INSERT INTO ${table} AS op
           (tenant_id, connection_id, provider, environment, external_account_id, operation_key, commercial_state, snapshot, note_type)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9)
         ON CONFLICT (tenant_id, environment, provider, external_account_id, operation_key) DO UPDATE SET
           commercial_state = CASE
             WHEN op.commercial_state = 'canceled' THEN op.commercial_state
             WHEN EXCLUDED.commercial_state = 'canceled' THEN
               CASE WHEN op.commercial_state = 'pending' THEN 'canceled' ELSE op.commercial_state END
             WHEN ${rank('EXCLUDED.commercial_state')} > ${rank('op.commercial_state')} THEN EXCLUDED.commercial_state
             ELSE op.commercial_state END,
           snapshot = CASE
             WHEN ${rank('EXCLUDED.commercial_state')} > ${rank('op.commercial_state')}
               THEN EXCLUDED.snapshot
             WHEN ${rank('EXCLUDED.commercial_state')} = ${rank('op.commercial_state')}
                  AND EXCLUDED.snapshot->>'occurredAt' > op.snapshot->>'occurredAt'
               THEN ${REFRESHED_SNAPSHOT}
             ELSE op.snapshot END,
           updated_at = now()
         RETURNING *`,
        [
          input.tenantId,
          input.connectionId,
          input.provider,
          input.environment,
          input.externalAccountId,
          input.normalized.operationKey,
          input.normalized.commercialState,
          JSON.stringify(input.normalized),
          input.noteType ?? 'nfse',
        ],
      );
      return this.fromRow(rows[0]);
    });
  }

  findById(id: string, tenantId: string): Promise<IntegrationOperation | null> {
    return runWithTenant(tenantId, async () => {
      const row = await this.repo.findOne({ where: { id, tenantId } });
      return row ? this.toDomain(row) : null;
    });
  }

  findByExternalRef(input: {
    tenantId: string;
    connectionId: string;
    ref: string;
    value: string;
  }): Promise<IntegrationOperation | null> {
    return runWithTenant(input.tenantId, async () => {
      const rows: Array<Record<string, unknown>> = await this.repo.query(
        `SELECT * FROM ${this.table()}
         WHERE tenant_id = $1 AND connection_id = $2
           AND snapshot #>> ARRAY['externalRefs', $3::text] = $4
         ORDER BY created_at DESC LIMIT 1`,
        [input.tenantId, input.connectionId, input.ref, input.value],
      );
      return rows.length > 0 ? this.fromRow(rows[0]) : null;
    });
  }

  findByInvoiceId(
    invoiceId: string,
    tenantId: string,
  ): Promise<IntegrationOperation | null> {
    return runWithTenant(tenantId, async () => {
      const row = await this.repo.findOne({ where: { invoiceId, tenantId } });
      return row ? this.toDomain(row) : null;
    });
  }

  listSoldItems(
    connectionId: string,
    tenantId: string,
    limit: number,
  ): Promise<NormalizedOperation['items']> {
    return runWithTenant(tenantId, async () => {
      const rows: Array<{ item: NormalizedOperation['items'][number] }> =
        await this.repo.query(
          `SELECT sale.item FROM (
             SELECT snapshot, created_at FROM ${this.table()}
             WHERE tenant_id = $1 AND connection_id = $2
             ORDER BY created_at DESC LIMIT $3
           ) recent
           CROSS JOIN LATERAL jsonb_array_elements(
             CASE WHEN jsonb_typeof(recent.snapshot->'items') = 'array'
                  THEN recent.snapshot->'items' ELSE '[]'::jsonb END
           ) AS sale(item)
           ORDER BY recent.created_at DESC`,
          [tenantId, connectionId, limit],
        );
      return rows.map((row) => row.item);
    });
  }

  listWaitingForCustomer(input: {
    tenantId: string;
    connectionId: string;
    ref: string;
    value: string;
    limit: number;
  }): Promise<IntegrationOperation[]> {
    return runWithTenant(input.tenantId, async () => {
      const rows: Array<Record<string, unknown>> = await this.repo.query(
        `SELECT * FROM ${this.table()}
         WHERE tenant_id = $1 AND connection_id = $2
           AND fiscal_status = 'needs_attention' AND block_reason = 'customer_tax_id_missing'
           AND invoice_id IS NULL AND emission_request IS NULL
           AND snapshot #>> ARRAY['externalRefs', $3::text] = $4
         ORDER BY created_at ASC LIMIT $5`,
        [
          input.tenantId,
          input.connectionId,
          input.ref,
          input.value,
          input.limit,
        ],
      );
      return rows.map((row) => this.fromRow(row));
    });
  }

  listByConnection(
    connectionId: string,
    tenantId: string,
    limit: number,
  ): Promise<IntegrationOperation[]> {
    return runWithTenant(tenantId, async () =>
      (
        await this.repo.find({
          where: { connectionId, tenantId },
          order: { createdAt: 'DESC' },
          take: limit,
        })
      ).map((row) => this.toDomain(row)),
    );
  }

  listNeedingAttention(
    tenantId: string,
    environment: 'test' | 'live',
    limit: number,
  ): Promise<IntegrationOperation[]> {
    return runWithTenant(tenantId, async () =>
      (
        await this.repo.find({
          where: {
            tenantId,
            environment,
            fiscalStatus: 'needs_attention',
            invoiceId: IsNull(),
          },
          order: { createdAt: 'DESC' },
          take: limit,
        })
      ).map((row) => this.toDomain(row)),
    );
  }

  applyResolution(
    id: string,
    tenantId: string,
    resolution: Parameters<
      IIntegrationOperationRepository['applyResolution']
    >[2],
  ): Promise<IntegrationOperation | null> {
    return runWithTenant(tenantId, async () => {
      let snapshot = 'snapshot';
      const params: Record<string, string> = {};
      if (resolution.customer) {
        snapshot = TYPED_CUSTOMER(snapshot);
        params.customer = JSON.stringify(resolution.customer);
      }
      if (resolution.service) {
        snapshot = `jsonb_set(${snapshot}, '{serviceOverride}', :service::jsonb, true)`;
        params.service = JSON.stringify(resolution.service);
      }
      if (resolution.productOverride) {
        snapshot = `jsonb_set(${snapshot}, '{productOverride}', :product::jsonb, true)`;
        params.product = JSON.stringify(resolution.productOverride);
      }
      if (resolution.sendEmail !== undefined) {
        snapshot = `jsonb_set(${snapshot}, '{sendEmailOverride}', :sendEmail::jsonb, true)`;
        params.sendEmail = JSON.stringify(resolution.sendEmail);
      }
      const query = this.repo
        .createQueryBuilder()
        .update()
        .set({
          snapshot: () => snapshot,
          fiscalStatus: 'none',
          blockReason: null,
        })
        .where(
          'id = :id AND tenant_id = :tenantId AND emission_request IS NULL AND invoice_id IS NULL',
          { id, tenantId },
        );
      for (const [key, value] of Object.entries(params))
        query.setParameter(key, value);
      const result = await query.execute();
      if (!result.affected) return null;
      const row = await this.repo.findOneOrFail({ where: { id, tenantId } });
      return this.toDomain(row);
    });
  }

  freezeEmission(
    id: string,
    tenantId: string,
    emission: FrozenEmission,
  ): Promise<IntegrationOperation> {
    return runWithTenant(tenantId, async () => {
      await this.repo
        .createQueryBuilder()
        .update()
        .set({
          ruleId: emission.ruleId,
          emissionRequest: emission.request,
          emissionRequestHash: emission.requestHash,
          idempotencyKey: emission.idempotencyKey,
        } as QueryDeepPartialEntity<IntegrationOperationOrmEntity>)
        .where(
          'id = :id AND tenant_id = :tenantId AND emission_request IS NULL',
          {
            id,
            tenantId,
          },
        )
        .execute();
      const row = await this.repo.findOneOrFail({ where: { id, tenantId } });
      return this.toDomain(row);
    });
  }

  unfreezeEmission(id: string, tenantId: string): Promise<void> {
    return runWithTenant(tenantId, async () => {
      await this.repo.update(
        { id, tenantId },
        {
          ruleId: null,
          emissionRequest: null,
          emissionRequestHash: null,
          idempotencyKey: null,
        },
      );
    });
  }

  setFiscal(
    id: string,
    tenantId: string,
    status: FiscalStatus,
    blockReason: BlockReason | null,
    invoiceId?: string,
  ): Promise<void> {
    return runWithTenant(tenantId, async () => {
      await this.repo.update(
        { id, tenantId },
        {
          fiscalStatus: status,
          blockReason,
          ...(invoiceId ? { invoiceId } : {}),
        },
      );
    });
  }

  updateCustomer(
    id: string,
    tenantId: string,
    customer: NormalizedCustomer,
  ): Promise<IntegrationOperation | null> {
    return runWithTenant(tenantId, async () => {
      const result = await this.repo
        .createQueryBuilder()
        .update()
        .set({
          snapshot: () => TYPED_CUSTOMER('snapshot'),
          fiscalStatus: 'none',
          blockReason: null,
        })
        .where(
          'id = :id AND tenant_id = :tenantId AND emission_request IS NULL',
          {
            id,
            tenantId,
          },
        )
        .setParameter('customer', JSON.stringify(customer))
        .execute();
      if (!result.affected) return null;
      const row = await this.repo.findOneOrFail({ where: { id, tenantId } });
      return this.toDomain(row);
    });
  }

  private table(): string {
    const { driver } = this.repo.manager.connection;
    return this.repo.metadata.tablePath
      .split('.')
      .map((part) => driver.escape(part))
      .join('.');
  }

  /** Raw rows from RETURNING * come back in snake_case. */
  private fromRow(row: Record<string, unknown>): IntegrationOperation {
    return {
      id: row.id as string,
      tenantId: row.tenant_id as string,
      connectionId: row.connection_id as string,
      provider: row.provider as string,
      environment: row.environment as 'test' | 'live',
      externalAccountId: row.external_account_id as string,
      operationKey: row.operation_key as string,
      noteType: (row.note_type as IntegrationOperation['noteType']) ?? 'nfse',
      commercialState:
        row.commercial_state as IntegrationOperation['commercialState'],
      fiscalStatus: row.fiscal_status as FiscalStatus,
      blockReason: row.block_reason as BlockReason | null,
      snapshot: parseSnapshot(row.snapshot as Record<string, unknown>),
      ruleId: row.rule_id as string | null,
      emissionRequest: row.emission_request as Record<string, unknown> | null,
      emissionRequestHash: row.emission_request_hash as string | null,
      idempotencyKey: row.idempotency_key as string | null,
      invoiceId: row.invoice_id as string | null,
      createdAt: row.created_at as Date,
      updatedAt: row.updated_at as Date,
    };
  }

  private toDomain(row: IntegrationOperationOrmEntity): IntegrationOperation {
    return {
      ...row,
      noteType: (row.noteType as IntegrationOperation['noteType']) ?? 'nfse',
      commercialState:
        row.commercialState as IntegrationOperation['commercialState'],
      fiscalStatus: row.fiscalStatus as FiscalStatus,
      blockReason: row.blockReason as BlockReason | null,
      snapshot: parseSnapshot(row.snapshot),
    };
  }
}
