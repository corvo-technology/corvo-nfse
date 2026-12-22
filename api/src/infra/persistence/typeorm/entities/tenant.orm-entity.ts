import {
  ForeignKey,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity({ name: 'tenants' })
@Index('idx_tenants_owner_creation_key', ['ownerUserId', 'creationKey'], {
  unique: true,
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

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}
