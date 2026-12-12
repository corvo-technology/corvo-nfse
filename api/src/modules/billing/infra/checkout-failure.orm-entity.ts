import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

/** Platform table (no RLS): a checkout that failed, read by the business watchdog. */
@Entity('checkout_failures')
export class CheckoutFailureOrmEntity {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ name: 'tenant_id', type: 'uuid' }) tenantId!: string;
  @Column({ type: 'varchar', length: 10 }) provider!: string;
  @Column({ type: 'varchar', length: 10 }) kind!: string;
  @Column({ type: 'varchar', length: 200, nullable: true }) reason!:
    string | null;
  @Column({ name: 'created_at', type: 'timestamptz', default: () => 'now()' })
  createdAt!: Date;
}
