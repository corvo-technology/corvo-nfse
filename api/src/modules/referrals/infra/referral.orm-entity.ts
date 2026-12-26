import { Column, Entity, PrimaryColumn } from 'typeorm';

/*
 * The referral tables are read and written with raw SQL; these entities only describe the schema.
 * RLS is by signed-in person (see the CreateReferrals migration).
 */

const now = () => 'now()';

@Entity('referral_participants')
export class ReferralParticipantOrmEntity {
  @PrimaryColumn({ name: 'auth_user_id', type: 'uuid' }) authUserId!: string;
  @Column({ type: 'varchar', length: 16 }) code!: string;
  @Column({ name: 'terms_version', type: 'varchar', length: 20 })
  termsVersion!: string;
  @Column({ name: 'terms_accepted_at', type: 'timestamptz' })
  termsAcceptedAt!: Date;
  @Column({ type: 'jsonb', default: () => `'[]'::jsonb` })
  acceptances!: Array<{ version: string; at: string }>;
  @Column({ name: 'pix_key_enc', type: 'text', nullable: true })
  pixKeyEnc!: string | null;
  @Column({
    name: 'pix_key_mask',
    type: 'varchar',
    length: 160,
    nullable: true,
  })
  pixKeyMask!: string | null;
  @Column({ name: 'created_at', type: 'timestamptz', default: now })
  createdAt!: Date;
}

@Entity('referrals')
export class ReferralOrmEntity {
  @PrimaryColumn({ type: 'uuid', default: () => 'gen_random_uuid()' })
  id!: string;
  @Column({ name: 'referrer_user_id', type: 'uuid' }) referrerUserId!: string;
  @Column({ name: 'referred_user_id', type: 'uuid' }) referredUserId!: string;
  @Column({ name: 'first_payment_at', type: 'timestamptz', nullable: true })
  firstPaymentAt!: Date | null;
  @Column({ name: 'first_plan_payment_id', type: 'uuid', nullable: true })
  firstPlanPaymentId!: string | null;
  @Column({ name: 'created_at', type: 'timestamptz', default: now })
  createdAt!: Date;
}

@Entity('referral_payouts')
export class ReferralPayoutOrmEntity {
  @PrimaryColumn({ type: 'uuid', default: () => 'gen_random_uuid()' })
  id!: string;
  @Column({ name: 'referrer_user_id', type: 'uuid' }) referrerUserId!: string;
  @Column({ name: 'amount_cents', type: 'integer' }) amountCents!: number;
  @Column({ name: 'pix_key_enc', type: 'text' }) pixKeyEnc!: string;
  @Column({ name: 'pix_key_mask', type: 'varchar', length: 160 })
  pixKeyMask!: string;
  @Column({ type: 'varchar', length: 10, default: 'requested' })
  status!: string;
  @Column({ name: 'idempotency_key', type: 'varchar', length: 200 })
  idempotencyKey!: string;
  @Column({
    name: 'reject_reason',
    type: 'varchar',
    length: 500,
    nullable: true,
  })
  rejectReason!: string | null;
  @Column({ name: 'requested_at', type: 'timestamptz', default: now })
  requestedAt!: Date;
  @Column({ name: 'decided_at', type: 'timestamptz', nullable: true })
  decidedAt!: Date | null;
  @Column({ name: 'decided_by', type: 'uuid', nullable: true })
  decidedBy!: string | null;
}

@Entity('referral_commissions')
export class ReferralCommissionOrmEntity {
  @PrimaryColumn({ type: 'uuid', default: () => 'gen_random_uuid()' })
  id!: string;
  @Column({ name: 'referral_id', type: 'uuid' }) referralId!: string;
  @Column({ name: 'referrer_user_id', type: 'uuid' }) referrerUserId!: string;
  @Column({ name: 'referred_user_id', type: 'uuid' }) referredUserId!: string;
  @Column({ name: 'payment_intent_id', type: 'uuid' }) paymentIntentId!: string;
  @Column({ type: 'varchar', length: 20 }) kind!: string;
  @Column({ name: 'base_cents', type: 'integer' }) baseCents!: number;
  @Column({ name: 'first_percent', type: 'smallint' }) firstPercent!: number;
  @Column({ name: 'recurring_percent', type: 'smallint' })
  recurringPercent!: number;
  @Column({ name: 'amount_cents', type: 'integer' }) amountCents!: number;
  @Column({ name: 'reversed_cents', type: 'integer', default: 0 })
  reversedCents!: number;
  @Column({ name: 'paid_at', type: 'timestamptz' }) paidAt!: Date;
  @Column({ name: 'available_at', type: 'timestamptz' }) availableAt!: Date;
  @Column({ name: 'payout_id', type: 'uuid', nullable: true })
  payoutId!: string | null;
  @Column({ name: 'cancelled_at', type: 'timestamptz', nullable: true })
  cancelledAt!: Date | null;
  @Column({
    name: 'cancel_reason',
    type: 'varchar',
    length: 500,
    nullable: true,
  })
  cancelReason!: string | null;
  @Column({ name: 'created_at', type: 'timestamptz', default: now })
  createdAt!: Date;
}
