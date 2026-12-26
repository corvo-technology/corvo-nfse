import { Column, CreateDateColumn, Entity, PrimaryColumn } from 'typeorm';

/**
 * Platform table (no tenant, no RLS, no foreign keys): the public roadmap. Read and written with raw
 * SQL by `RoadmapRepository`; the entity only describes the schema. The author columns are for the
 * platform admin only and never reach a member or public response.
 */
@Entity('roadmap_items')
export class RoadmapItemOrmEntity {
  @PrimaryColumn({ type: 'uuid', default: () => 'gen_random_uuid()' })
  id!: string;
  @Column({ type: 'varchar', length: 20 }) status!: string;
  @Column({ name: 'title_pt', type: 'varchar', length: 200 }) titlePt!: string;
  @Column({ name: 'description_pt', type: 'text' }) descriptionPt!: string;
  @Column({ name: 'title_en', type: 'varchar', length: 200, nullable: true })
  titleEn!: string | null;
  @Column({ name: 'description_en', type: 'text', nullable: true })
  descriptionEn!: string | null;
  @Column({ name: 'launched_at', type: 'timestamptz', nullable: true })
  launchedAt!: Date | null;
  @Column({ name: 'suggested_by_auth_user_id', type: 'uuid', nullable: true })
  suggestedByAuthUserId!: string | null;
  @Column({ name: 'suggested_by_tenant_id', type: 'uuid', nullable: true })
  suggestedByTenantId!: string | null;
  @CreateDateColumn({
    name: 'created_at',
    type: 'timestamptz',
    default: () => 'now()',
  })
  createdAt!: Date;
  @Column({ name: 'updated_at', type: 'timestamptz', default: () => 'now()' })
  updatedAt!: Date;
}
