import { Column, Entity, PrimaryGeneratedColumn, Unique } from 'typeorm';

@Entity('integration_customer_links')
@Unique('uq_integration_customer_links_ref', [
  'tenantId',
  'connectionId',
  'environment',
  'refKind',
  'refValue',
])
export class IntegrationCustomerLinkOrmEntity {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'tenant_id', type: 'uuid' }) tenantId!: string;
  @Column({ name: 'connection_id', type: 'uuid' }) connectionId!: string;
  @Column({ type: 'varchar', length: 10 }) environment!: 'test' | 'live';
  @Column({ name: 'ref_kind', type: 'varchar', length: 40 }) refKind!: string;
  @Column({ name: 'ref_value', type: 'varchar', length: 200 })
  refValue!: string;
  /** CPF or CNPJ without punctuation, as `customers.tax_id` and the sale snapshot keep it. */
  @Column({ name: 'tax_id', type: 'varchar', length: 14 }) taxId!: string;
  @Column({ type: 'varchar', length: 255, nullable: true }) email!:
    string | null;
  @Column({ name: 'confirmed_at', type: 'timestamptz' }) confirmedAt!: Date;
  @Column({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
}
