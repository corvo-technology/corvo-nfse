import type { MunicipalityRow } from './municipality-list';

export interface StoredMunicipalityList {
  rows: MunicipalityRow[];
  /** Day the panel said it was updated (YYYY-MM-DD). */
  panelDate: string;
}

/** Where the last good list is kept. */
export abstract class MunicipalityListRepository {
  abstract get(): Promise<StoredMunicipalityList | null>;
  /** Atomic, and never goes back to an older panel date. */
  abstract save(list: StoredMunicipalityList, now: Date): Promise<void>;
}
