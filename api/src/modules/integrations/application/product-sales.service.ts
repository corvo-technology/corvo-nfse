import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CompanyService } from '@/modules/company/application/company.service';
import { municipalityByName } from '@/modules/invoice/infra/danfse/danfse-municipalities';
import { NfeMarketplacesService } from '@/modules/nfe-marketplaces/application/nfe-marketplaces.service';
import { ServiceFavoritesService } from '@/modules/service-favorites/application/service-favorites.service';
import type { NfeMarketplace } from '@/modules/nfe-marketplaces/domain/nfe-marketplace';
import type { IntegrationConnection } from '../domain/integration-connection';
import type { IntegrationOperation } from '../domain/integration-operation';
import { IIntegrationOperationRepository } from '../domain/integration-operation.repository';
import {
  ProductInvoicePort,
  type IssueProductInvoiceCommand,
} from '../domain/product-invoice.port';
import {
  draftProductSale,
  type ProductSale,
  type ProductSaleContext,
} from '../domain/product-invoice-planner';
import {
  IIntegrationProductLinkRepository,
  linkItem,
  productKeyOf,
  type CatalogProduct,
  type ProductLink,
} from '../domain/product-link';
import type { CancelInvoiceCommand } from '../domain/invoice-cancellation.port';

/** How many recent sales the list of sold products is read from. */
const RECENT_SALES = 500;

export interface SoldProduct {
  key: string;
  externalProductId: string | null;
  sku: string | null;
  name: string | null;
  /** The linked saved product, or null while it has to be chosen. */
  product: { id: string; description: string; code: string | null } | null;
  source: 'manual' | 'code' | null;
}

/**
 * What the product invoice (NF-e) of a sale needs from the rest of the workspace: the saved
 * products and their links, the company, the marketplace and the NF-e emission itself.
 */
@Injectable()
export class ProductSales {
  constructor(
    private readonly config: ConfigService,
    private readonly links: IIntegrationProductLinkRepository,
    private readonly operations: IIntegrationOperationRepository,
    private readonly favorites: ServiceFavoritesService,
    private readonly companies: CompanyService,
    private readonly marketplaces: NfeMarketplacesService,
    private readonly invoices: ProductInvoicePort,
  ) {}

  /** `INTEGRATIONS_NFE_ENABLED`, off by default: the API neither offers nor accepts `nfe`. */
  get enabled(): boolean {
    return this.config.get<boolean>('INTEGRATIONS_NFE_ENABLED') === true;
  }

  catalog(companyId: string, tenantId: string): Promise<CatalogProduct[]> {
    return this.favorites.list(companyId, tenantId, 'product');
  }

  async context(
    connection: IntegrationConnection,
  ): Promise<ProductSaleContext> {
    const { id, tenantId, companyId, environment } = connection;
    const [links, products, company] = await Promise.all([
      this.links.list(id, tenantId),
      this.catalog(companyId, tenantId),
      this.companies.findById(companyId, tenantId, environment),
    ]);
    return {
      links,
      products,
      municipalityByName,
      companyUf: company.addressState?.trim().toUpperCase() || null,
    };
  }

  async draft(
    connection: IntegrationConnection,
    operation: IntegrationOperation,
  ): Promise<ProductSale> {
    return draftProductSale(operation.snapshot, await this.context(connection));
  }

  async marketplace(
    connection: Pick<IntegrationConnection, 'companyId' | 'tenantId'>,
    id: string,
  ): Promise<NfeMarketplace | null> {
    const saved = await this.marketplaces.list(
      connection.companyId,
      connection.tenantId,
    );
    return saved.find((marketplace) => marketplace.id === id) ?? null;
  }

  /** The products seen on the sales of a connection, with what each one is linked to. */
  async soldProducts(
    connection: IntegrationConnection,
  ): Promise<SoldProduct[]> {
    const [items, links, products] = await Promise.all([
      this.operations.listSoldItems(
        connection.id,
        connection.tenantId,
        RECENT_SALES,
      ),
      this.links.list(connection.id, connection.tenantId),
      this.catalog(connection.companyId, connection.tenantId),
    ]);
    const seen = new Map<string, SoldProduct>();
    for (const item of items) {
      const key = productKeyOf(item);
      if (!key || seen.has(key)) continue;
      const { product, source } = linkItem(item, undefined, links, products);
      seen.set(key, {
        key,
        externalProductId: item.externalProductId,
        sku: item.sku ?? null,
        name: item.description,
        product: product
          ? {
              id: product.id,
              description: product.description,
              code: product.code,
            }
          : null,
        source,
      });
    }
    return [...seen.values()];
  }

  /** `productId` null goes back to the automatic link by code. */
  async saveLink(
    connection: IntegrationConnection,
    productKey: string,
    productId: string | null,
  ): Promise<void> {
    if (productId === null)
      await this.links.remove(connection.id, connection.tenantId, productKey);
    else
      await this.links.save(connection.id, connection.tenantId, {
        productKey,
        productId,
      } satisfies ProductLink);
  }

  issue(command: IssueProductInvoiceCommand): Promise<{ invoiceId: string }> {
    return this.invoices.issue(command);
  }

  findInvoice(
    operation: IntegrationOperation,
    idempotencyKey: string,
  ): Promise<string | null> {
    return this.invoices.findByIdempotencyKey(
      operation.tenantId,
      operation.environment,
      idempotencyKey,
    );
  }

  cancel(command: CancelInvoiceCommand) {
    return this.invoices.cancel(command);
  }
}
