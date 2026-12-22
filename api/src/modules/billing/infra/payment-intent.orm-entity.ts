import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
} from 'typeorm';
import type { PixCheckout, ReferralTerms } from '../domain/payment-intent';

@Entity({ name: 'payment_intents' })
@Index('uq_payment_intents_provider_ref', ['provider', 'providerRef'], {
  unique: true,
})
@Index('uq_payment_intents_tenant_key', ['tenantId', 'idempotencyKey'], {
  unique: true,
  where: 'idempotency_key IS NOT NULL',
})
@Index('idx_payment_intents_referral_sync', ['paidAt'], {
  where: 'referral_sync',
})
export class PaymentIntentOrmEntity {
  @PrimaryColumn('uuid') id!: string;
  @Column({ name: 'tenant_id', type: 'uuid' }) tenantId!: string;
  @Column({ type: 'varchar', length: 10 }) kind!: string;
  @Column({ name: 'plan_slug', type: 'varchar', nullable: true })
  planSlug!: string | null;
  @Column({ type: 'varchar', length: 10, nullable: true }) cycle!:
    string | null;
  @Column({ type: 'integer', nullable: true }) units!: number | null;
  @Column({ name: 'amount_cents', type: 'integer' }) amountCents!: number;
  @Column({ type: 'varchar', length: 10 }) provider!: string;
  @Column({ name: 'provider_ref', type: 'varchar', length: 100 })
  providerRef!: string;
  @Column({
    name: 'idempotency_key',
    type: 'varchar',
    length: 200,
    nullable: true,
  })
  idempotencyKey!: string | null;
  @Column({ type: 'varchar', length: 12 }) status!: string;
  @Column({ name: 'expires_at', type: 'timestamptz', nullable: true })
  expiresAt!: Date | null;
  @Column({ name: 'paid_at', type: 'timestamptz', nullable: true })
  paidAt!: Date | null;
  @Column({ type: 'jsonb', nullable: true }) checkout!: PixCheckout | null;
  /** What the provider really charged (after discounts). Null: `amountCents`. */
  @Column({ name: 'paid_cents', type: 'integer', nullable: true })
  paidCents?: number | null;
  /** Returned to the buyer so far (cumulative). */
  @Column({ name: 'refunded_cents', type: 'integer', default: 0 })
  refundedCents?: number;
  /** Set when the payment is confirmed: whether the referral program was on. */
  @Column({ name: 'referral_eligible', type: 'boolean', nullable: true })
  referralEligible?: boolean | null;
  /** Rates and deadlines in force when the payment was confirmed. */
  @Column({ name: 'referral_rules', type: 'jsonb', nullable: true })
  referralRules?: ReferralTerms | null;
  /** The referral commission of this payment still has to be (re)computed. */
  @Column({ name: 'referral_sync', type: 'boolean', default: false })
  referralSync?: boolean;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}
