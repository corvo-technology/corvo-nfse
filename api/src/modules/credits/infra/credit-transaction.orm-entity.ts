import { Index as ManagedIndex } from 'typeorm';
import { Check, Unique } from 'typeorm';
import {
  ForeignKey,
  Index,
  Entity,
  Column,
  PrimaryGeneratedColumn,
  CreateDateColumn,
} from 'typeorm';

@Entity('credit_transactions')
@ForeignKey(
  'InvoiceOrmEntity',
  ['reservedInvoiceId', 'tenantId'],
  ['id', 'tenantId'],
  { name: 'fk_credit_invoice_tenant', deferrable: 'INITIALLY DEFERRED' },
)
@ForeignKey(
  'BillingUsagePeriod',
  ['periodId', 'tenantId'],
  ['id', 'tenantId'],
  { name: 'fk_credit_period_tenant' },
)
@ForeignKey(
  'BillingUsagePeriod',
  ['productPeriodId', 'tenantId'],
  ['id', 'tenantId'],
  { name: 'fk_credit_product_period_tenant' },
)
@ForeignKey(
  'CreditTransactionOrmEntity',
  ['relatedTransactionId', 'tenantId'],
  ['id', 'tenantId'],
  { name: 'fk_credit_related_tenant' },
)
@ForeignKey('TenantOrmEntity', ['tenantId'], ['id'], {
  name: 'fk_credit_transactions_tenant',
  onDelete: 'CASCADE',
})
@Index('idx_credit_transactions_tenant_created_at', ['tenantId', 'createdAt'])
@Index('idx_credit_invoice_debit', ['reservedInvoiceId'], {
  unique: true,
  where: `reserved_invoice_id IS NOT NULL`,
})
@Index('idx_credit_invoice_refund', ['relatedTransactionId'], {
  unique: true,
  where: `type = 'invoice_rejected'`,
})
@Index('idx_credit_transactions_reservation', ['reservedInvoiceId'], {
  where: `"is_reservation" = true`,
})
@Index('uq_credit_payment_ref', ['tenantId', 'stripeSessionId'], {
  unique: true,
  where: `stripe_session_id IS NOT NULL AND type = 'purchase' AND created_at >= TIMESTAMPTZ '2026-11-05 00:00:00+00'`,
})
@Index('idx_credit_product_period', ['tenantId', 'productPeriodId'], {
  where: `product_period_id IS NOT NULL`,
})
@Index('idx_credit_note_pack', ['tenantId'], {
  where: `note_bucket = 'pack' OR pack_units IS NOT NULL`,
})
@Check('ck_credit_note_bucket', `"note_bucket" IN ('product', 'pack')`)
@Check('ck_credit_pack_units', `"pack_units" > 0`)
@Unique('uq_credit_transactions_id_tenant', ['id', 'tenantId'])
@ManagedIndex('idx_credit_transactions_cursor', { synchronize: false })
export class CreditTransactionOrmEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'tenant_id', type: 'uuid' })
  tenantId!: string;

  @Column({ type: 'integer' })
  amount!: number;

  @Column({ type: 'varchar', length: 50 })
  type!: string;

  @Column({ type: 'text', nullable: true })
  description?: string;

  @Column({
    name: 'stripe_session_id',
    type: 'varchar',
    length: 255,
    nullable: true,
  })
  stripeSessionId?: string;

  @Column({ type: 'jsonb', nullable: true })
  metadata?: Record<string, unknown>;

  @Column({ name: 'amount_brl_cents', type: 'integer', nullable: true })
  amountBrlCents?: number;

  @Column({ name: 'unit_price_cents_applied', type: 'integer', nullable: true })
  unitPriceCentsApplied?: number;

  @Column({ name: 'plan_id_snapshot', type: 'uuid', nullable: true })
  planIdSnapshot?: string;

  @Column({ type: 'varchar', length: 20, nullable: true })
  source?: string;

  @Column({ name: 'channel_slug', type: 'varchar', length: 20, nullable: true })
  channelSlug?: string;

  @Column({ name: 'reserved_invoice_id', type: 'uuid', nullable: true })
  reservedInvoiceId?: string;

  @Column({ name: 'reserved_nfe_document_id', type: 'uuid', nullable: true })
  reservedNfeDocumentId?: string;

  @Column({
    name: 'reserved_document_type',
    type: 'varchar',
    length: 10,
    default: 'nfse',
  })
  reservedDocumentType!: string;

  @Column({ name: 'period_id', type: 'uuid', nullable: true })
  periodId?: string;

  @Column({ name: 'is_reservation', type: 'boolean', default: false })
  isReservation!: boolean;

  @Column({ name: 'related_transaction_id', type: 'uuid', nullable: true })
  relatedTransactionId?: string;

  /** On a shared workspace's reservation: who paid, and from which period or avulso debit. */
  @Column({ name: 'paid_by_tenant_id', type: 'uuid', nullable: true })
  paidByTenantId?: string;

  @Column({ name: 'paid_period_id', type: 'uuid', nullable: true })
  paidPeriodId?: string;

  @Column({ name: 'paid_transaction_id', type: 'uuid', nullable: true })
  paidTransactionId?: string;

  /** Product notes only: whether the period quota or a pack of 10 paid. */
  @Column({ name: 'note_bucket', type: 'varchar', length: 10, nullable: true })
  noteBucket?: string;

  /** The usage period a product note counts in. */
  @Column({ name: 'product_period_id', type: 'uuid', nullable: true })
  productPeriodId?: string;

  /** On the avulso debit that opened a pack: the product notes it added. */
  @Column({ name: 'pack_units', type: 'integer', nullable: true })
  packUnits?: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}
