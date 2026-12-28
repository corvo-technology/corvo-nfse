import { Column, CreateDateColumn, Entity, PrimaryColumn } from 'typeorm';

@Entity('implementation_requests')
export class ImplementationRequestOrmEntity {
  @PrimaryColumn('uuid') id!: string;
  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  createdAt!: Date;
  @Column({ type: 'varchar', length: 100 }) name!: string;
  @Column({ type: 'varchar', length: 120 }) company!: string;
  @Column({ type: 'varchar', length: 254 }) email!: string;
  @Column({ type: 'varchar', length: 11, nullable: true })
  whatsapp!: string | null;
  @Column({ type: 'varchar', length: 8, array: true }) issues!: string[];
  @Column({ type: 'varchar', length: 20, nullable: true })
  volume!: string | null;
  @Column({ type: 'varchar', length: 10, nullable: true })
  server!: string | null;
  @Column({ type: 'varchar', length: 12, default: 'new' }) status!: string;
  @Column({
    type: 'timestamptz',
    name: 'status_changed_at',
    default: () => 'now()',
  })
  statusChangedAt!: Date;
}
