import { Injectable } from '@nestjs/common';
import { In, IsNull, MoreThanOrEqual, Not, type Repository } from 'typeorm';
import { TypeOrmRepositoryHelper } from '@/infra/persistence/typeorm/typeorm-repository.helper';
import {
  PaymentIntentStore,
  type PaymentIntent,
  type PaymentIntentStatus,
} from '../domain/payment-intent';
import { PaymentIntentOrmEntity } from './payment-intent.orm-entity';

const toDomain = (row: PaymentIntentOrmEntity): PaymentIntent => ({
  ...row,
  kind: row.kind as PaymentIntent['kind'],
  cycle: row.cycle as PaymentIntent['cycle'],
  provider: row.provider as PaymentIntent['provider'],
  status: row.status as PaymentIntentStatus,
});

/**
 * Provider-keyed lookups run without a tenant context: webhooks only know the correlationID.
 * Inside a tenant transaction (`BillingRepository.locked`) every call joins it, so marking a payment
 * paid and delivering it commit together or not at all.
 */
@Injectable()
export class TypeOrmPaymentIntentStore extends PaymentIntentStore {
  constructor(private readonly db: TypeOrmRepositoryHelper) {
    super();
  }
  private get repo(): Repository<PaymentIntentOrmEntity> {
    return this.db.repository(PaymentIntentOrmEntity);
  }
  async findByKey(tenantId: string, idempotencyKey: string) {
    const row = await this.repo.findOneBy({ tenantId, idempotencyKey });
    return row ? toDomain(row) : null;
  }
  async findById(tenantId: string, id: string) {
    const row = await this.repo.findOneBy({ tenantId, id });
    return row ? toDomain(row) : null;
  }
  async findLiveSubscriptions(tenantId: string) {
    const rows = await this.repo.find({
      where: {
        tenantId,
        provider: 'woovi',
        kind: 'plan',
        cycle: 'monthly',
        // Contract rows carry the idempotency key; per-cycle charge rows do not.
        idempotencyKey: Not(IsNull()),
        status: In(['pending', 'authorized']),
      },
      order: { createdAt: 'DESC' },
    });
    return rows.map(toDomain);
  }
  async findByProviderId(
    provider: PaymentIntent['provider'],
    providerId: string,
  ) {
    const row = await this.repo
      .createQueryBuilder('p')
      .where('p.provider = :provider', { provider })
      .andWhere("p.checkout ->> 'providerId' = :providerId", { providerId })
      .getOne();
    return row ? toDomain(row) : null;
  }
  async findPendingSince(provider: PaymentIntent['provider'], since: Date) {
    const rows = await this.repo.find({
      where: { provider, status: 'pending', createdAt: MoreThanOrEqual(since) },
      order: { createdAt: 'ASC' },
    });
    return rows.map(toDomain);
  }
  async listPaid(tenantId: string, limit: number) {
    const rows = await this.repo.find({
      where: { tenantId, status: 'paid' },
      order: { paidAt: 'DESC' },
      take: limit,
    });
    return rows.map(toDomain);
  }
  async findByRef(provider: string, providerRef: string) {
    const row = await this.repo.findOneBy({ provider, providerRef });
    return row ? toDomain(row) : null;
  }
  async insert(intent: PaymentIntent) {
    await this.repo.insert({ ...intent });
  }
  async markPaid(id: string, paidAt: Date) {
    const result = await this.repo.update(
      { id, status: In(['pending', 'authorized', 'expired']) },
      { status: 'paid', paidAt },
    );
    return (result.affected ?? 0) > 0;
  }
  async setStatus(
    id: string,
    status: PaymentIntentStatus,
    onlyFrom?: PaymentIntentStatus[],
  ) {
    await this.repo.update(onlyFrom ? { id, status: In(onlyFrom) } : { id }, {
      status,
    });
  }
}
