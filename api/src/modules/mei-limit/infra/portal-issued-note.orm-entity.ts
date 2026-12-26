import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  ForeignKey,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

/**
 * An NFS-e the company issued (it is the provider) read from the national portal feed: its value and
 * emission date, taken from the stored XML. Notes Corvo issued are here too; the limit leaves them
 * out by their access key.
 */
@Entity('portal_issued_notes')
@ForeignKey('TenantOrmEntity', ['tenantId'], ['id'], {
  name: 'portal_issued_notes_tenant_id_fkey',
  onDelete: 'CASCADE',
})
@ForeignKey(
  'CompanyOrmEntity',
  ['companyId', 'tenantId', 'environment'],
  ['id', 'tenantId', 'environment'],
  { name: 'fk_portal_issued_notes_company', onDelete: 'CASCADE' },
)
@Check('ck_portal_issued_notes_environment', `environment IN ('test','live')`)
@Index(
  'uq_portal_issued_notes_key',
  ['companyId', 'environment', 'accessKey'],
  { unique: true },
)
@Index('idx_portal_issued_notes_issued', [
  'companyId',
  'environment',
  'issuedAt',
])
@Index('idx_portal_issued_notes_tenant', ['tenantId'])
export class PortalIssuedNoteOrmEntity {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'tenant_id', type: 'uuid' }) tenantId!: string;
  @Column({ name: 'company_id', type: 'uuid' }) companyId!: string;
  @Column({ type: 'varchar', length: 10 }) environment!: string;
  @Column({ name: 'access_key', type: 'varchar', length: 60 })
  accessKey!: string;
  @Column({ name: 'issued_at', type: 'timestamptz' }) issuedAt!: Date;
  @Column({ type: 'numeric', precision: 15, scale: 2 }) amount!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}
