/** A favorite is a service (to fill the NFS-e) or a product (to fill the NF-e and NFC-e items). */
export type FavoriteKind = 'service' | 'product';

export interface ServiceFavorite {
  id: string;
  tenantId: string;
  companyId: string;
  kind: FavoriteKind;
  /** Short name; on a product it is the start of the description. */
  label: string;
  description: string;
  /** cTribNac; only on a service. */
  serviceCode: string | null;
  /** Default amount in cents, when the service always costs the same. */
  amountCents: number | null;
  municipalityCode: string | null;
  /** Product fields (null on a service). */
  code: string | null;
  gtin: string | null;
  ncm: string | null;
  cest: string | null;
  /** CFOP for a buyer in the company's own state. */
  cfop: string | null;
  /** CFOP (starts with 6) for a buyer in another state; only what the customer informed. */
  cfopInterstate: string | null;
  unit: string | null;
  /** Price of one unit, in reais. */
  unitPrice: number | null;
  /** 102 or 400; null follows the company. */
  csosn: string | null;
  origin: number | null;
  createdAt: Date;
}

/** What is saved; a service leaves the product fields out and the other way round. */
export interface NewServiceFavorite {
  kind?: FavoriteKind;
  label: string;
  description: string;
  serviceCode?: string | null;
  amountCents?: number | null;
  municipalityCode?: string | null;
  code?: string | null;
  gtin?: string | null;
  ncm?: string | null;
  cest?: string | null;
  cfop?: string | null;
  cfopInterstate?: string | null;
  unit?: string | null;
  unitPrice?: number | null;
  csosn?: string | null;
  origin?: number | null;
}

/** The fields to change; a key left out keeps the saved value. */
export type FavoriteChanges = Partial<Omit<NewServiceFavorite, 'kind'>>;

export interface FavoritePageRequest {
  limit: number;
  /** Position of the last row of the previous page. */
  after?: { sort: string; id: string };
}

export interface FavoritePageRow {
  favorite: ServiceFavorite;
  /** Value the list is ordered by, to build the cursor. */
  sort: string;
}

/**
 * The products of one company inside the transaction that holds the company lock, so that the
 * checks (code, description, limit) and the write cannot race another write.
 */
export interface ProductStore {
  count(): Promise<number>;
  findById(id: string): Promise<ServiceFavorite | null>;
  findByDescription(description: string): Promise<ServiceFavorite | null>;
  /** Exact code, any case. Older data may hold the same code on more than one product. */
  findByCodes(codes: string[]): Promise<ServiceFavorite[]>;
  /** A product with the same description (any case) is updated instead of repeated. */
  save(input: NewServiceFavorite): Promise<ServiceFavorite>;
  update(id: string, changes: FavoriteChanges): Promise<ServiceFavorite | null>;
}

export abstract class IServiceFavoriteRepository {
  abstract list(
    companyId: string,
    tenantId: string,
    kind?: FavoriteKind,
    code?: string,
  ): Promise<ServiceFavorite[]>;
  /** Up to `limit + 1` rows, so the caller knows whether there is another page. */
  abstract listPage(
    companyId: string,
    tenantId: string,
    kind: FavoriteKind,
    page: FavoritePageRequest,
    code?: string,
  ): Promise<FavoritePageRow[]>;
  /**
   * The products with any of these codes (exact, any case). A code may match more than one
   * product (older data): the caller decides what to do.
   */
  abstract findProductsByCodes(
    companyId: string,
    tenantId: string,
    codes: string[],
  ): Promise<ServiceFavorite[]>;
  abstract findById(
    id: string,
    companyId: string,
    tenantId: string,
  ): Promise<ServiceFavorite | null>;
  /**
   * A product with the same description (any case) is updated instead of repeated. The rules of
   * a product (code, limit) need `withProductLock`.
   */
  abstract create(
    companyId: string,
    tenantId: string,
    input: NewServiceFavorite,
  ): Promise<ServiceFavorite>;
  /** Changes a service; returns null when it does not exist for this tenant and company. */
  abstract updateService(
    id: string,
    companyId: string,
    tenantId: string,
    changes: FavoriteChanges,
  ): Promise<ServiceFavorite | null>;
  abstract withProductLock<T>(
    companyId: string,
    tenantId: string,
    work: (products: ProductStore) => Promise<T>,
  ): Promise<T>;
  /** Returns false when the favorite does not exist for this tenant and company. */
  abstract delete(
    id: string,
    companyId: string,
    tenantId: string,
  ): Promise<boolean>;
}
