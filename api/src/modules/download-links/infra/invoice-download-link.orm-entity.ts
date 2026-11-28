import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  ForeignKey,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

@Entity('invoice_download_links')
@ForeignKey('TenantOrmEntity', ['tenantId'], ['id'], {
  name: 'invoice_download_links_tenant_id_fkey',
  onDelete: 'CASCADE',
})
@Check(
  'ck_invoice_download_links_kind',
  `invoice_kind IN ('nfse', 'nfe', 'nfce')`,
)
@Check(
  'ck_invoice_download_links_environment',
  `environment IN ('test', 'live')`,
)
@Index('uq_invoice_download_links_token_hash', ['tokenHash'], { unique: true })
@Index(
  'uq_invoice_download_links_active',
  ['tenantId', 'invoiceKind', 'invoiceId'],
  { unique: true, where: '"revoked_at" IS NULL' },
)
export class InvoiceDownloadLinkOrmEntity {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'tenant_id', type: 'uuid' }) tenantId!: string;
  @Column({ type: 'varchar', length: 4 }) environment!: string;
  @Column({ name: 'invoice_kind', type: 'varchar', length: 4 })
  invoiceKind!: string;
  @Column({ name: 'invoice_id', type: 'uuid' }) invoiceId!: string;
  @Column({ name: 'token_hash', type: 'char', length: 64 }) tokenHash!: string;
  @Column({ name: 'token_ciphertext', type: 'text' }) tokenCiphertext!: string;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
  @Column({ name: 'revoked_at', type: 'timestamptz', nullable: true })
  revokedAt!: Date | null;
}
