import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  ForeignKey,
  Index,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';

@Entity('nfe_marketplaces')
@ForeignKey('TenantOrmEntity', ['tenantId'], ['id'], {
  name: 'nfe_marketplaces_tenant_id_fkey',
  onDelete: 'CASCADE',
})
@ForeignKey('CompanyOrmEntity', ['companyId'], ['id'], {
  name: 'nfe_marketplaces_company_id_fkey',
  onDelete: 'CASCADE',
})
@Check('ck_nfe_marketplaces_cnpj', `cnpj ~ '^[0-9A-Z]{12}[0-9]{2}$'`)
@Unique('uq_nfe_marketplaces_company_cnpj', ['companyId', 'cnpj'])
@Index('idx_nfe_marketplaces_tenant', ['tenantId'])
export class NfeMarketplaceOrmEntity {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'tenant_id', type: 'uuid' }) tenantId!: string;
  @Column({ name: 'company_id', type: 'uuid' }) companyId!: string;
  @Column({ type: 'varchar', length: 60 }) name!: string;
  @Column({ type: 'varchar', length: 14 }) cnpj!: string;
  @Column({ name: 'store_id', type: 'varchar', length: 60 }) storeId!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}
