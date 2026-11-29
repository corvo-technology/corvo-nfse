/** Rates of one NCM in the IBPT table ("De Olho no Imposto"), in percent. */
export interface IbptRates {
  nationalFederal: string;
  importedFederal: string;
  state: string;
  municipal: string;
}

export type IbptLookupResult =
  | {
      status: 'found';
      rates: IbptRates;
      /** Version of the table (the `versao` of the IBPT file). */
      version: string;
      /** Last day (`YYYY-MM-DD`) the table is valid. */
      validTo: string;
    }
  /** The table of the UF is there but has no such NCM. */
  | { status: 'ncm_not_found'; version: string }
  /** There is no table for this UF (or none was installed at all). */
  | { status: 'unavailable' };

/** Where the approximate-tax rates come from. The emission never calls anything outside the process. */
export abstract class IIbptTable {
  abstract lookup(uf: string, ncm: string): Promise<IbptLookupResult>;
}

/**
 * Which rate applies: the imported one for the origins the IBPT treats as foreign goods
 * (1, 2, 3, 6, 7, 8), the national one for the rest (0, 4, 5).
 */
export const isImportedOrigin = (origin: number): boolean =>
  [1, 2, 3, 6, 7, 8].includes(origin);
