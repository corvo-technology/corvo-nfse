import { Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { ReferralsConfig } from '@/infra/config/configuration.types';
import { In, IsNull, MoreThanOrEqual, Not, type Repository } from 'typeorm';
import { TypeOrmRepositoryHelper } from '@/infra/persistence/typeorm/typeorm-repository.helper';
import {
  PaymentIntentStore,
  type PaymentIntent,
  type PaymentIntentStatus,
  type ReferralTerms,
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
  constructor(
    private readonly db: TypeOrmRepositoryHelper,
    @Optional() private readonly config?: ConfigService,
  ) {
    super();
  }
  /** What a confirmed payment tells the referral program, committed with the confirmation. */
  private referralMarks() {
    const config = this.config?.get<ReferralsConfig>('referrals');
    const rules: ReferralTerms | null = config
      ? {
          firstPaymentPercent: config.firstPaymentPercent,
          recurringPercent: config.recurringPercent,
          commissionMonths: config.commissionMonths,
          holdDays: config.holdDays,
        }
      : null;
    return {
      referralEligible: config?.enabled ?? false,
      referralRules: rules,
      referralSync: true,
    };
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
    await this.repo.insert({
      ...intent,
      ...(intent.status === 'paid' ? this.referralMarks() : {}),
    });
  }
  async markPaid(id: string, paidAt: Date, paidCents?: number) {
    const result = await this.repo.update(
      { id, status: In(['pending', 'authorized', 'expired']) },
      {
        status: 'paid',
        paidAt,
        ...(paidCents === undefined ? {} : { paidCents }),
        ...this.referralMarks(),
      },
    );
    return (result.affected ?? 0) > 0;
  }
  async recordRefund(id: string, refundedCents: number) {
    await this.repo
      .createQueryBuilder()
      .update()
      .set({
        refundedCents: () => 'GREATEST(refunded_cents, :refunded)',
        // A payment from before the program has no commission to redo.
        referralSync: () => 'referral_eligible IS NOT NULL',
      })
      .where('id = :id', { id, refunded: Math.max(0, refundedCents) })
      .execute();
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
