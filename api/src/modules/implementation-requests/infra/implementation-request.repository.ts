import { createHash, randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { Equal, IsNull, MoreThan, type FindOperator } from 'typeorm';
import { TypeOrmRepositoryHelper } from '@/infra/persistence/typeorm/typeorm-repository.helper';
import { UnitOfWorkPort } from '@/infra/transactions/unit-of-work.port';
import { queryCursorPage } from '@/shared/http/keyset-pagination';
import type { CursorPage, CursorQuery } from '@/shared/http/pagination';
import {
  ISSUED_DOCUMENTS,
  REQUEST_STATUSES,
  type ImplementationRequest,
  type IssuedDocument,
  type MonthlyVolume,
  type RequestStatus,
  type ServerAnswer,
  type StoredImplementationRequest,
} from '../domain/implementation-request';
import { ImplementationRequestOrmEntity } from './implementation-request.orm-entity';

/** The same data sent again within this window is the same request. */
export const REPEAT_WINDOW_MS = 10 * 60 * 1000;

function toRequest(
  row: ImplementationRequestOrmEntity,
): StoredImplementationRequest {
  return {
    id: row.id,
    createdAt: row.createdAt,
    name: row.name,
    company: row.company,
    email: row.email,
    whatsapp: row.whatsapp,
    issues: row.issues as IssuedDocument[],
    volume: row.volume as MonthlyVolume | null,
    server: row.server as ServerAnswer | null,
    status: row.status as RequestStatus,
    statusChangedAt: row.statusChangedAt,
  };
}

@Injectable()
export class ImplementationRequestRepository {
  constructor(
    private readonly db: TypeOrmRepositoryHelper,
    private readonly unitOfWork: UnitOfWorkPort,
  ) {}

  private rows() {
    return this.db.repository(ImplementationRequestOrmEntity);
  }

  /** `false` when the same data already arrived within the window: nothing is stored again. */
  insertUnlessRepeated(input: ImplementationRequest): Promise<boolean> {
    const fields = {
      name: input.name,
      company: input.company,
      email: input.email,
      whatsapp: input.whatsapp ?? null,
      // One order, so the same choices compare equal however they were sent.
      issues: ISSUED_DOCUMENTS.filter((id) => input.issues.includes(id)),
      volume: input.volume ?? null,
      server: input.server ?? null,
    };
    const fingerprint = createHash('sha256')
      .update(JSON.stringify(fields))
      .digest('hex');
    return this.unitOfWork.execute(async () => {
      // Two taps at once: the second waits for the first to commit, then finds its row.
      await this.db
        .manager()
        .query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
          `implementation_request:${fingerprint}`,
        ]);
      const repeated = await this.rows().existsBy({
        name: fields.name,
        company: fields.company,
        email: fields.email,
        whatsapp: fields.whatsapp ?? IsNull(),
        // TypeORM reads a plain array as a list of values: compare the column itself.
        issues: Equal(fields.issues) as unknown as FindOperator<string>,
        volume: fields.volume ?? IsNull(),
        server: fields.server ?? IsNull(),
        createdAt: MoreThan(new Date(Date.now() - REPEAT_WINDOW_MS)),
      });
      if (repeated) return false;
      await this.rows().insert({ id: randomUUID(), ...fields });
      return true;
    });
  }

  /** Newest first. */
  listPage(
    status: RequestStatus | undefined,
    options: CursorQuery,
  ): Promise<CursorPage<StoredImplementationRequest>> {
    const query = this.rows().createQueryBuilder('request');
    if (status) query.where('request.status = :status', { status });
    return queryCursorPage(
      query,
      options,
      ['implementation-requests', status ?? 'all'],
      toRequest,
    );
  }

  async countByStatus(): Promise<Record<RequestStatus, number>> {
    const rows = await this.rows()
      .createQueryBuilder('request')
      .select('request.status', 'status')
      .addSelect('count(*)::int', 'count')
      .groupBy('request.status')
      .getRawMany<{ status: RequestStatus; count: number }>();
    const counts = Object.fromEntries(
      REQUEST_STATUSES.map((status) => [status, 0]),
    ) as Record<RequestStatus, number>;
    for (const row of rows) counts[row.status] = row.count;
    return counts;
  }

  /** Locks the row, so two changes at once cannot read the same previous status. */
  async findForUpdate(id: string): Promise<StoredImplementationRequest | null> {
    const row = await this.rows().findOne({
      where: { id },
      lock: { mode: 'pessimistic_write' },
    });
    return row ? toRequest(row) : null;
  }

  async setStatus(id: string, status: RequestStatus, at: Date): Promise<void> {
    await this.rows().update({ id }, { status, statusChangedAt: at });
  }

  async remove(id: string): Promise<void> {
    await this.rows().delete({ id });
  }
}
