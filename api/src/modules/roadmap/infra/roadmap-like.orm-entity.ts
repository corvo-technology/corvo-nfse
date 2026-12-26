import { Column, CreateDateColumn, Entity, PrimaryColumn } from 'typeorm';

/**
 * Platform table (no RLS, no foreign keys): one like per person. `tenant_id` is the workspace that was
 * active when the person liked; it never changes afterwards and is only used for the admin counts.
 */
@Entity('roadmap_likes')
export class RoadmapLikeOrmEntity {
  @PrimaryColumn({ name: 'item_id', type: 'uuid' }) itemId!: string;
  @PrimaryColumn({ name: 'auth_user_id', type: 'uuid' }) authUserId!: string;
  @Column({ name: 'tenant_id', type: 'uuid' }) tenantId!: string;
  @CreateDateColumn({
    name: 'created_at',
    type: 'timestamptz',
    default: () => 'now()',
  })
  createdAt!: Date;
}
