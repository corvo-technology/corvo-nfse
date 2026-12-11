import { Index as ManagedIndex } from 'typeorm';
import {
  ForeignKey,
  Index,
  Check,
  Entity,
  Column,
  PrimaryGeneratedColumn,
  CreateDateColumn,
} from 'typeorm';

@Entity('nfse_certificates')
@ForeignKey('CompanyOrmEntity', ['companyId'], ['id'], {
  name: 'fk_nfse_certificates_company',
  onDelete: 'CASCADE',
})
@ForeignKey('TenantOrmEntity', ['tenantId'], ['id'], {
  name: 'fk_nfse_certificates_tenant',
  onDelete: 'CASCADE',
})
@Index('idx_nfse_certificates_tenant_env_status', [
  'tenantId',
  'environment',
  'status',
])
@Index(
  'idx_nfse_certificates_tenant_proxy_fingerprint',
  ['tenantId', 'environment', 'fingerprint'],
  { unique: true, where: `"deleted_at" IS NULL AND "purpose" = 'proxy'` },
)
@Index('idx_nfse_certificates_company_status', ['companyId', 'status'])
@Index('idx_nfse_certificates_company_active', ['companyId'], {
  unique: true,
  where: `"status" = 'active' AND "deleted_at" IS NULL`,
})
@Check(
  'ck_nfse_certificates_status',
  `"status" IN ('active', 'expired', 'revoked')`,
)
@Check('ck_nfse_certificates_environment', `"environment" IN ('test', 'live')`)
@Check(
  'ck_nfse_certificates_scope',
  `"purpose" = 'proxy' OR "company_id" IS NOT NULL`,
)
@Check('ck_nfse_certificates_purpose', `"purpose" IN ('company', 'proxy')`)
@Check(
  'ck_nfse_certificates_holder_kind',
  `"holder_kind" IN ('cpf', 'cnpj', 'unknown')`,
)
@ManagedIndex('idx_certificates_cursor', { synchronize: false })
export class CertificateOrmEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  /** Null for a proxy certificate (the CHECK ck_nfse_certificates_scope requires it otherwise). */
  @Column({ name: 'company_id', type: 'uuid', nullable: true })
  companyId!: string | null;

  @Column({ name: 'tenant_id', type: 'uuid' })
  tenantId!: string;

  @Column({ name: 'environment', type: 'varchar', length: 10 })
  environment!: string;

  /** 'company' (uploaded for one company) or 'proxy' (an office certificate shared by many). */
  @Column({ name: 'purpose', type: 'varchar', length: 10, default: 'company' })
  purpose!: string;

  @Column({
    name: 'holder_tax_id',
    type: 'varchar',
    length: 14,
    nullable: true,
  })
  holderTaxId?: string | null;

  @Column({ name: 'holder_kind', type: 'varchar', length: 10 })
  holderKind!: string;

  @Column({ name: 'holder_name', type: 'varchar', length: 255, nullable: true })
  holderName?: string | null;

  @Column({ name: 'serial_number', type: 'varchar', length: 100 })
  serialNumber!: string;

  @Column({ name: 'issuer', type: 'varchar', length: 500 })
  issuer!: string;

  @Column({ name: 'subject', type: 'varchar', length: 500 })
  subject!: string;

  @Column({ name: 'fingerprint', type: 'varchar', length: 100 })
  fingerprint!: string;

  @Column({ name: 'valid_from', type: 'timestamptz' })
  validFrom!: Date;

  @Column({ name: 'valid_until', type: 'timestamptz' })
  validUntil!: Date;

  @Column({ name: 'status', type: 'varchar', length: 20, default: 'active' })
  status!: string;

  @Column({ name: 'encrypted_blob', type: 'bytea' })
  encryptedBlob!: Buffer;

  @Column({ name: 'encrypted_dek', type: 'bytea' })
  encryptedDek!: Buffer;

  @Column({ name: 'dek_iv', type: 'bytea' })
  dekIv!: Buffer;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @Column({ name: 'deleted_at', type: 'timestamptz', nullable: true })
  deletedAt?: Date;
}
