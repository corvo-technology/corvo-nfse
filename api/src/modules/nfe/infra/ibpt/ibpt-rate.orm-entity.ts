import { Column, Entity, PrimaryColumn } from 'typeorm';

/**
 * Platform table (no tenant, no RLS): IBPT approximate-tax rates fetched from the official API, one row
 * per NCM x ex x UF. Read and written with raw SQL by `IbptRateCache`; the entity only describes the schema.
 */
@Entity('ibpt_rates')
export class IbptRateOrmEntity {
  @PrimaryColumn({ type: 'varchar', length: 8 }) ncm!: string;
  @PrimaryColumn({ type: 'smallint', default: 0 }) ex!: number;
  @PrimaryColumn({ type: 'char', length: 2 }) uf!: string;
  @Column({ type: 'numeric', precision: 7, scale: 2 }) nacional!: string;
  @Column({ type: 'numeric', precision: 7, scale: 2 }) estadual!: string;
  @Column({ type: 'numeric', precision: 7, scale: 2 }) importado!: string;
  @Column({ type: 'numeric', precision: 7, scale: 2 }) municipal!: string;
  @Column({ type: 'varchar', length: 20 }) versao!: string;
  @Column({ name: 'vigencia_inicio', type: 'date' }) vigenciaInicio!: string;
  @Column({ name: 'vigencia_fim', type: 'date' }) vigenciaFim!: string;
  @Column({ type: 'varchar', length: 20, nullable: true }) chave!:
    string | null;
  @Column({ type: 'varchar', length: 100, nullable: true }) fonte!:
    string | null;
  @Column({ name: 'fetched_at', type: 'timestamptz', default: () => 'now()' })
  fetchedAt!: Date;
}
