import {
  Check,
  ForeignKey,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity({ name: 'tenants' })
@Check(
  'ck_tenants_deletion_scope',
  `deletion_scope IN ('workspace', 'account')`,
)
@Check('ck_tenants_billing_not_self', '"billing_tenant_id" <> "id"')
@Check('ck_tenants_monthly_note_limit', '"monthly_note_limit" > 0')
@Check(
  'ck_tenants_limit_needs_payer',
  '"monthly_note_limit" IS NULL OR "billing_tenant_id" IS NOT NULL',
)
@Index('idx_tenants_billing_tenant', ['billingTenantId'], {
  where: 'billing_tenant_id IS NOT NULL',
})
@ForeignKey('TenantOrmEntity', ['billingTenantId'], ['id'], {
  name: 'fk_tenants_billing_tenant',
  onDelete: 'RESTRICT',
})
@Index('idx_tenants_owner_creation_key', ['ownerUserId', 'creationKey'], {
  unique: true,
})
@Index('idx_tenants_billing_external_id', ['billingTenantId', 'externalId'], {
  unique: true,
  where: 'external_id IS NOT NULL',
})
@ForeignKey('AuthUserOrmEntity', ['ownerUserId'], ['id'], {
  name: 'fk_tenants_owner',
  onDelete: 'SET NULL',
})
@ForeignKey('PlanOrmEntity', ['planId'], ['id'], {
  name: 'fk_tenants_plan',
  onDelete: 'RESTRICT',
})
export class TenantOrmEntity {
  @PrimaryColumn('uuid')
  id!: string;

  @Column({ name: 'plan_id', type: 'uuid', nullable: true })
  planId!: string | null;

  /** Name given by a person; null shows as an unnamed workspace. */
  @Column({ name: 'name', type: 'varchar', length: 60, nullable: true })
  name!: string | null;

  /** Who owns the workspace: cannot be removed or demoted. */
  @Column({ name: 'owner_user_id', type: 'uuid', nullable: true })
  ownerUserId!: string | null;

  /** Idempotency key of the request that created it, unique per owner. */
  @Column({ name: 'creation_key', type: 'varchar', length: 64, nullable: true })
  creationKey!: string | null;

  /** The workspace whose plan pays for this one's notes; null when it has its own plan. */
  @Column({ name: 'billing_tenant_id', type: 'uuid', nullable: true })
  billingTenantId?: string | null;

  /** Notes a shared workspace may use per billing period; null means no limit. */
  @Column({ name: 'monthly_note_limit', type: 'integer', nullable: true })
  monthlyNoteLimit?: number | null;

  /** Set while the workspace waits to be erased: it is read-only until then. */
  @Column({
    name: 'deletion_requested_at',
    type: 'timestamptz',
    nullable: true,
  })
  deletionRequestedAt?: Date | null;

  @Column({
    name: 'deletion_scheduled_at',
    type: 'timestamptz',
    nullable: true,
  })
  deletionScheduledAt?: Date | null;

  @Column({ name: 'deletion_requested_by', type: 'uuid', nullable: true })
  deletionRequestedBy?: string | null;

  /** `account` when it goes because its owner's account goes. */
  @Column({
    name: 'deletion_scope',
    type: 'varchar',
    length: 10,
    nullable: true,
  })
  deletionScope?: 'workspace' | 'account' | null;

  /** The job started erasing: it can no longer be undone. */
  @Column({ name: 'deletion_started_at', type: 'timestamptz', nullable: true })
  deletionStartedAt?: Date | null;

  /** The API caller's own reference; unique among the workspaces of one payer. */
  @Column({ name: 'external_id', type: 'varchar', length: 100, nullable: true })
  externalId?: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}
