import type { NormalizedOperation } from './connector';

type SaleItem = NormalizedOperation['items'][number];

/** A saved product, as far as the product invoice reads it. */
export interface CatalogProduct {
  id: string;
  description: string;
  code: string | null;
  gtin: string | null;
  ncm: string | null;
  cest: string | null;
  cfop: string | null;
  cfopInterstate: string | null;
  unit: string | null;
  csosn: string | null;
  origin: number | null;
}

export interface ProductLink {
  productKey: string;
  productId: string;
}

export abstract class IIntegrationProductLinkRepository {
  abstract list(connectionId: string, tenantId: string): Promise<ProductLink[]>;
  abstract save(
    connectionId: string,
    tenantId: string,
    link: ProductLink,
  ): Promise<void>;
  abstract remove(
    connectionId: string,
    tenantId: string,
    productKey: string,
  ): Promise<void>;
}

const MAX_KEY = 300;

/**
 * What identifies a product of the platform across sales: its id, else its SKU, else its name. An
 * item with none of them can only be linked on the sale itself.
 */
export function productKeyOf(item: SaleItem): string | null {
  const id = item.externalProductId?.trim();
  if (id) return `id:${id}`.slice(0, MAX_KEY);
  const sku = item.sku?.trim();
  if (sku) return `sku:${sku}`.slice(0, MAX_KEY);
  const name = item.description?.trim().replace(/\s+/g, ' ').toLowerCase();
  return name ? `name:${name}`.slice(0, MAX_KEY) : null;
}

const codeKey = (code: string | null | undefined): string =>
  (code ?? '').trim().toLowerCase();

/** The codes of an item that may match the code of a saved product. */
export function codesOf(item: SaleItem): string[] {
  return [item.sku, item.externalProductId]
    .map((code) => code?.trim() ?? '')
    .filter(Boolean);
}

export interface LinkedItem {
  product: CatalogProduct | null;
  /** `manual`: chosen by the client; `code`: same code, and only one product has it. */
  source: 'manual' | 'code' | null;
}

/**
 * The saved product of an item: the one chosen on the sale, else the one chosen for the connection,
 * else the only product whose code equals the item's SKU or platform id (any case).
 */
export function linkItem(
  item: SaleItem,
  chosenOnSale: string | undefined,
  links: ProductLink[],
  products: CatalogProduct[],
): LinkedItem {
  const key = productKeyOf(item);
  const manualId =
    chosenOnSale ?? links.find((link) => link.productKey === key)?.productId;
  const manual = products.find((product) => product.id === manualId);
  if (manual) return { product: manual, source: 'manual' };
  const codes = new Set(codesOf(item).map(codeKey));
  const matches = products.filter(
    (product) => codeKey(product.code) && codes.has(codeKey(product.code)),
  );
  return matches.length === 1
    ? { product: matches[0], source: 'code' }
    : { product: null, source: null };
}
