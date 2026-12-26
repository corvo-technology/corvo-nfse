import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  PrimaryColumn,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';

/** Money received by a workspace that was erased. No data of its customers. */
@Entity('retained_payments')
export class RetainedPaymentOrmEntity {
  @PrimaryColumn('uuid') id!: string;
  @Column({ name: 'tenant_id', type: 'uuid' }) tenantId!: string;
  @Column({ type: 'varchar', length: 20 }) provider!: string;
  @Column({ name: 'provider_ref', type: 'varchar', length: 255 })
  providerRef!: string;
  @Column({ type: 'varchar', length: 20 }) kind!: string;
  @Column({ name: 'plan_slug', type: 'varchar', length: 50, nullable: true })
  planSlug!: string | null;
  @Column({ type: 'varchar', length: 10, nullable: true })
  cycle!: string | null;
  @Column({ type: 'integer', nullable: true }) units!: number | null;
  @Column({ name: 'amount_cents', type: 'integer' }) amountCents!: number;
  @Column({ name: 'paid_cents', type: 'integer', nullable: true })
  paidCents!: number | null;
  @Column({ name: 'refunded_cents', type: 'integer', default: 0 })
  refundedCents!: number;
  @Column({ type: 'varchar', length: 20 }) status!: string;
  @Column({ name: 'paid_at', type: 'timestamptz' }) paidAt!: Date;
  @Column({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
}

/** One e-mail about a deletion. The address is erased once it is queued. */
@Entity('deletion_notices')
@Unique('uq_deletion_notices_key', ['dedupeKey'])
@Check(
  'ck_deletion_notices_kind',
  `kind IN ('requested', 'reminder', 'completed')`,
)
@Check('ck_deletion_notices_target', `target IN ('workspace', 'account')`)
export class DeletionNoticeOrmEntity {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'dedupe_key', type: 'varchar', length: 120 })
  dedupeKey!: string;
  @Column({ name: 'subject_id', type: 'uuid' }) subjectId!: string;
  @Column({ type: 'varchar', length: 20 }) kind!: string;
  @Column({ type: 'varchar', length: 10 }) target!: string;
  @Column({ type: 'varchar', length: 320, nullable: true })
  email!: string | null;
  @Column({
    name: 'workspace_name',
    type: 'varchar',
    length: 60,
    nullable: true,
  })
  workspaceName!: string | null;
  @Column({ name: 'scheduled_at', type: 'timestamptz' }) scheduledAt!: Date;
  @Column({ name: 'sent_at', type: 'timestamptz', nullable: true })
  sentAt!: Date | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}
