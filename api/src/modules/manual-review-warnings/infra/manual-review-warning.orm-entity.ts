import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  ForeignKey,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

@Entity('manual_review_warnings')
@ForeignKey('TenantOrmEntity', ['tenantId'], ['id'], {
  name: 'manual_review_warnings_tenant_id_fkey',
  onDelete: 'CASCADE',
})
@Check(
  'ck_manual_review_warnings_type',
  `document_type IN ('nfse', 'nfe', 'nfce')`,
)
@Check('ck_manual_review_warnings_stage', `stage IN (1, 2)`)
@Index(
  'uq_manual_review_warnings_document_stage',
  ['documentId', 'stage', 'enteredAt'],
  { unique: true },
)
@Index('idx_manual_review_warnings_tenant', ['tenantId'])
export class ManualReviewWarningOrmEntity {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'tenant_id', type: 'uuid' }) tenantId!: string;
  @Column({ name: 'document_type', type: 'varchar', length: 4 })
  documentType!: string;
  @Column({ name: 'document_id', type: 'uuid' }) documentId!: string;
  @Column({ type: 'smallint' }) stage!: number;
  @Column({ name: 'entered_at', type: 'timestamptz' }) enteredAt!: Date;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}
