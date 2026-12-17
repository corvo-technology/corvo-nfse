/** A marketplace the company sells on: picked in the NF-e to fill the intermediary (NT 2020.006). */
export interface NfeMarketplace {
  id: string;
  companyId: string;
  /** How the seller calls it, e.g. "TikTok Shop". */
  name: string;
  /** CNPJ of the platform, 14 characters without punctuation. */
  cnpj: string;
  /** The company's store id on the platform (`idCadIntTran`). */
  storeId: string;
  createdAt: Date;
}

export interface NewNfeMarketplace {
  name: string;
  cnpj: string;
  storeId: string;
}

export abstract class INfeMarketplaceRepository {
  abstract list(companyId: string, tenantId: string): Promise<NfeMarketplace[]>;
  /** The same CNPJ in the company updates the saved marketplace instead of repeating it. */
  abstract save(
    companyId: string,
    tenantId: string,
    input: NewNfeMarketplace,
  ): Promise<NfeMarketplace>;
  /** Returns false when it does not exist for this tenant and company. */
  abstract delete(
    id: string,
    companyId: string,
    tenantId: string,
  ): Promise<boolean>;
}
