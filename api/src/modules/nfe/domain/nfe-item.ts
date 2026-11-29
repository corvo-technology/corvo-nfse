/** Tax groups of one item: ICMSSN (CSOSN 102, 101, 400 or 500) and PISOutr/COFINSOutr (CST). */
export interface NfeItemTax {
  origin: number;
  csosn: string;
  pisCst: string;
  cofinsCst: string;
}

/** Approximate taxes of the item (Lei 12.741/2012), from the IBPT table. Money as 2-place strings. */
export interface ApproximateTaxes {
  federal: string;
  state: string;
  municipal: string;
  total: string;
  /** `total` over the value of the item, 2 places. */
  percent: string;
  source: 'IBPT';
  /** Version of the IBPT table the rates came from. */
  version: string;
  /** Last day (`YYYY-MM-DD`) the table is valid. */
  validTo: string;
}

/** CSOSN 500 (ICMS charged before by substitution): informational, only what the customer sent. */
export interface Icms500Info {
  vBCSTRet: string;
  pST: string;
  vICMSSubstituto?: string;
  vICMSSTRet: string;
}

/**
 * What the fiscal engine filled for one item (and what the customer sent over it). Stored with the
 * item, so every later attempt builds exactly the same XML.
 */
export interface NfeItemCalc {
  approximateTaxes: ApproximateTaxes | null;
  /** `vTotTrib` of the item: the customer's value, or the IBPT total. Null when neither exists. */
  vTotTrib: string | null;
  /** CSOSN 101 only: the rate of the credit (4 places) and its value (2 places). */
  pCredSN: string | null;
  vCredICMSSN: string | null;
  icms500: Icms500Info | null;
}

/**
 * One stored item. Decimals are strings exactly as the database returns them, so they never go
 * through a float; `total` is `vProd` of the item, already rounded to 2 places.
 */
export interface NfeItem {
  nItem: number;
  code: string;
  gtin: string | null;
  description: string;
  ncm: string;
  cest: string | null;
  cfop: string;
  unit: string;
  quantity: string;
  unitPrice: string;
  total: string;
  discount: string;
  freight: string;
  insurance: string;
  other: string;
  tax: NfeItemTax;
  ibsCbs: Record<string, unknown> | null;
  /** Null on a note stored before the fiscal engine. */
  calc: NfeItemCalc | null;
}
