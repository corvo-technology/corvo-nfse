import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  ForeignKey,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

/** An "80%" or "100%" e-mail already sent: one row per company, year and level. */
@Entity('mei_limit_notices')
@ForeignKey('TenantOrmEntity', ['tenantId'], ['id'], {
  name: 'mei_limit_notices_tenant_id_fkey',
  onDelete: 'CASCADE',
})
@Check('ck_mei_limit_notices_level', 'level IN (80, 100)')
@Index(
  'uq_mei_limit_notices_company_year_level',
  ['companyId', 'year', 'level'],
  { unique: true },
)
@Index('idx_mei_limit_notices_tenant', ['tenantId'])
export class MeiLimitNoticeOrmEntity {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'tenant_id', type: 'uuid' }) tenantId!: string;
  @Column({ name: 'company_id', type: 'uuid' }) companyId!: string;
  @Column({ type: 'smallint' }) year!: number;
  @Column({ type: 'smallint' }) level!: number;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}
