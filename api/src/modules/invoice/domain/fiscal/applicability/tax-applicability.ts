export type Obligation =
  | { readonly status: 'REQUIRED' }
  | { readonly status: 'NOT_APPLICABLE'; readonly reason: string }
  | { readonly status: 'UNSUPPORTED'; readonly reason: string }
  | {
      readonly status: 'MISSING_CONFIGURATION';
      readonly reason: string;
      readonly missingFields: readonly string[];
    };

export interface TaxApplicability {
  readonly strategy: string;
  readonly customerRequired: boolean;
  readonly iss: Obligation;
  readonly issWithheld: Obligation;
  readonly federalWithholding: Obligation;
  readonly cbs: Obligation;
  readonly ibs: Obligation;
  readonly specialTreatment: Obligation;
  readonly collectionWaived: boolean;
  /**
   * Simples Nacional/MEI after the Ato Conjunto RFB/CGIBS nº 7/2026: the DPS
   * declares the IBSCBS group (CST, cClassTrib, cIndOp) with no amounts, since
   * IBS/CBS are collected in the DAS. `cbs`/`ibs` stay NOT_APPLICABLE and the
   * RTC engine is not called. Absent means false.
   */
  readonly ibscbsDeclaration?: boolean;
  readonly rulesVersion: string;
  readonly legalReferences: readonly string[];
}
