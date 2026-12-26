import {
  Check,
  Column,
  Entity,
  ForeignKey,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

/** What the MEI typed as billed outside Corvo, one row per company and year. */
@Entity('mei_manual_revenue')
@ForeignKey('TenantOrmEntity', ['tenantId'], ['id'], {
  name: 'mei_manual_revenue_tenant_id_fkey',
  onDelete: 'CASCADE',
})
@Check('ck_mei_manual_revenue_amount', 'amount >= 0')
@Index('uq_mei_manual_revenue_company_year', ['companyId', 'year'], {
  unique: true,
})
@Index('idx_mei_manual_revenue_tenant', ['tenantId'])
export class MeiManualRevenueOrmEntity {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'tenant_id', type: 'uuid' }) tenantId!: string;
  @Column({ name: 'company_id', type: 'uuid' }) companyId!: string;
  @Column({ type: 'smallint' }) year!: number;
  @Column({ type: 'numeric', precision: 15, scale: 2 }) amount!: string;
  @Column({ name: 'updated_at', type: 'timestamptz', default: () => 'now()' })
  updatedAt!: Date;
}
