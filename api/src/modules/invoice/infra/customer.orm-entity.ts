import {
  Check,
  Column,
  Entity,
  ForeignKey,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

import type { CustomerAddress } from '../domain/customer-directory';
import type { ForeignCustomer } from '../domain/foreign-customer';

@Entity('customers')
@ForeignKey('TenantOrmEntity', ['tenantId'], ['id'], {
  name: 'customers_tenant_id_fkey',
  onDelete: 'CASCADE',
})
@Check('ck_customers_environment', `environment IN ('test','live')`)
@Index('uq_customers_tax_id', ['tenantId', 'environment', 'taxId'], {
  unique: true,
})
@Check(
  'ck_customers_national_or_foreign',
  `(tax_id IS NOT NULL AND foreign_country IS NULL AND foreign_tax_id IS NULL AND foreign_no_tax_id_reason IS NULL AND foreign_address IS NULL) OR (tax_id IS NULL AND foreign_country ~ '^[A-Z]{2}$' AND foreign_country <> 'BR' AND foreign_address IS NOT NULL AND ((foreign_tax_id IS NOT NULL) <> (foreign_no_tax_id_reason IS NOT NULL)) AND (foreign_no_tax_id_reason IS NULL OR foreign_no_tax_id_reason IN ('exempt','not_required')))`,
)
@Index('idx_customers_recent', ['tenantId', 'environment', 'lastUsedAt'])
export class CustomerOrmEntity {
  @PrimaryGeneratedColumn('uuid') declare id: string;
  @Column({ name: 'tenant_id', type: 'uuid' }) declare tenantId: string;
  @Column({ type: 'varchar', length: 10 }) declare environment: string;
  @Column({ name: 'tax_id', type: 'varchar', length: 14, nullable: true })
  declare taxId: string | null;
  // Customer abroad (tax_id is null): country, NIF or the reason it has none, address abroad.
  @Column({
    name: 'foreign_country',
    type: 'varchar',
    length: 2,
    nullable: true,
  })
  declare foreignCountry: string | null;
  @Column({
    name: 'foreign_tax_id',
    type: 'varchar',
    length: 40,
    nullable: true,
  })
  declare foreignTaxId: string | null;
  @Column({
    name: 'foreign_no_tax_id_reason',
    type: 'varchar',
    length: 20,
    nullable: true,
  })
  declare foreignNoTaxIdReason: string | null;
  @Column({ name: 'foreign_address', type: 'jsonb', nullable: true })
  declare foreignAddress: Omit<
    ForeignCustomer,
    'taxId' | 'noTaxIdReason' | 'country'
  > | null;
  @Column({ type: 'varchar', length: 300 }) declare name: string;
  @Column({ type: 'varchar', length: 255, nullable: true })
  declare email: string | null;
  @Column({ type: 'jsonb', nullable: true })
  declare address: CustomerAddress | null;
  @Column({ name: 'ind_ie_dest', type: 'smallint', nullable: true })
  declare indIeDest: number | null;
  @Column({
    name: 'state_registration',
    type: 'varchar',
    length: 20,
    nullable: true,
  })
  declare stateRegistration: string | null;
  @Column({ name: 'last_used_at', type: 'timestamptz', default: () => 'now()' })
  declare lastUsedAt: Date;
  @Column({ name: 'created_at', type: 'timestamptz', default: () => 'now()' })
  declare createdAt: Date;
  @Column({ name: 'updated_at', type: 'timestamptz', default: () => 'now()' })
  declare updatedAt: Date;
}
