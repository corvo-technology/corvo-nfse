export interface DpsSequenceProps {
  companyId: string;
  series: string;
  currentNumber: number;
  updatedAt: Date;
}

/** What happened to a series change: done, already that series, or refused because a DPS number was used. */
export type DpsSeriesChange = 'changed' | 'unchanged' | 'locked';

export interface IDpsSequenceRepository {
  reserveNext(
    companyId: string,
    tenantId: string,
    environment: import('@/shared/domain/execution-environment').ExecutionEnvironment,
  ): Promise<{ series: string; number: number }>;

  /** The series and the last DPS number used (0 when none yet). */
  current(
    companyId: string,
    tenantId: string,
    environment: import('@/shared/domain/execution-environment').ExecutionEnvironment,
  ): Promise<{ series: string; lastNumber: number }>;

  /**
   * Makes the next DPS number follow `lastNumber`. It only moves forward: a lower value is
   * ignored, because going back would reuse numbers the Receita already has.
   */
  raiseTo(
    companyId: string,
    tenantId: string,
    environment: import('@/shared/domain/execution-environment').ExecutionEnvironment,
    lastNumber: number,
  ): Promise<{ series: string; lastNumber: number }>;

  /** When the numbering was confirmed with the government (null: not yet). */
  numberingCheckedAt(
    companyId: string,
    tenantId: string,
    environment: import('@/shared/domain/execution-environment').ExecutionEnvironment,
  ): Promise<Date | null>;

  /** Records that the numbering was confirmed. Does not change the number. */
  markNumberingChecked(
    companyId: string,
    tenantId: string,
    environment: import('@/shared/domain/execution-environment').ExecutionEnvironment,
  ): Promise<void>;

  /**
   * Switches the company to `series` only while no invoice of the company in this environment
   * holds a DPS number (a series never goes back once used). On success the numbering restarts
   * from its starting value and is flagged as not yet checked. One atomic conditional UPDATE.
   */
  changeSeriesIfUnused(
    companyId: string,
    tenantId: string,
    environment: import('@/shared/domain/execution-environment').ExecutionEnvironment,
    series: string,
  ): Promise<DpsSeriesChange>;
}

export const DPS_SEQUENCE_REPOSITORY = 'DPS_SEQUENCE_REPOSITORY';
