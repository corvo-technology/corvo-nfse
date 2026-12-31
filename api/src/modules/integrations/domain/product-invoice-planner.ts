import { createHash } from 'node:crypto';
import type {
  NfeAddressInput,
  NfeInput,
  NfeItemInput,
  NfePaymentInput,
} from '@/modules/nfe/domain/nfe-input';
import { Decimal } from '@/shared/types/money';
import { canonicalJson } from './canonical-json';
import type {
  NormalizedOperation,
  PaymentMethod,
  ProductAddress,
} from './connector';
import {
  commonBlockReason,
  idempotencyKeyFor,
  type PlanInput,
} from './emission-planner';
import type { BlockReason } from './integration-operation';
import { selectRule } from './integration-rule';
import {
  linkItem,
  productKeyOf,
  type CatalogProduct,
  type LinkedItem,
  type ProductLink,
} from './product-link';
import type { KnownRecipient } from './saved-customer.port';

/**
 * The NF-e of a paid sale of a sales platform. Nothing fiscal is guessed: what the sale, the saved
 * product and the saved customer do not say holds the sale, with one reason per cause.
 */

/** Finds a municipality by name within its UF; nothing when there is no single exact match. */
export type MunicipalityLookup = (
  name: string,
  uf: string,
) => { code: string; name: string } | undefined;

export interface ProductSaleContext {
  links: ProductLink[];
  /** The saved products of the connection's company. */
  products: CatalogProduct[];
  municipalityByName: MunicipalityLookup;
  /** UF of the issuing company, or null when its address lacks it. */
  companyUf: string | null;
}

export interface ProductSaleItem extends LinkedItem {
  index: number;
  key: string | null;
  name: string | null;
  externalProductId: string | null;
  sku: string | null;
  quantity: number;
  /** Null when the platform does not say it and it cannot be told from the total. */
  unitPrice: number | null;
  totalCents: number | null;
  discountCents: number;
  freightCents: number;
  otherCents: number;
  /** Fiscal fields the linked product lacks for this destination. */
  missingFields: string[];
}

export interface ProductSale {
  items: ProductSaleItem[];
  productsCents: number | null;
  discountCents: number;
  freightCents: number;
  otherCents: number;
  totalCents: number | null;
  paidCents: number;
  /** `totalCents - paidCents`; null while the total is unknown. */
  differenceCents: number | null;
  /** The values that do not add up were accepted by the client. */
  differenceAccepted: boolean;
  /** Complete and valid, or null. */
  address: NfeAddressInput | null;
  /** What is known of the address, to be completed. */
  partialAddress: ProductAddress | null;
}

const onlyText = (value: string | undefined): string => value?.trim() ?? '';
const within = (value: string, min: number, max: number) =>
  value.length >= min && value.length <= max;
const BRAZIL = /^(br|bra|brasil|brazil|1058)$/i;

/** The platform's address with what the client typed over it. */
function addressOf(
  snapshot: NormalizedOperation,
  lookup: MunicipalityLookup,
): { address: NfeAddressInput | null; partial: ProductAddress | null } {
  const sent = snapshot.deliveryAddress;
  const typed = Object.fromEntries(
    Object.entries(snapshot.productOverride?.address ?? {}).filter(
      ([, value]) => value !== undefined && value !== null,
    ),
  ) as ProductAddress;
  if (!sent && Object.keys(typed).length === 0)
    return { address: null, partial: null };
  const partial: ProductAddress = {
    street: typed.street ?? sent?.street,
    number: typed.number ?? sent?.number,
    complement: typed.complement ?? sent?.complement,
    district: typed.district ?? sent?.district,
    zip: typed.zip ?? sent?.zip,
    city: typed.city ?? sent?.city,
    state: (typed.state ?? sent?.state)?.toUpperCase(),
    // A code that came with the sale is only good for the city that came with it.
    cityCode:
      typed.cityCode ??
      (typed.city || typed.state ? undefined : sent?.municipalityCode),
  };
  const country = onlyText(sent?.country);
  // A delivery abroad is an export, which this invoice does not cover.
  if (country && !BRAZIL.test(country) && !typed.state)
    return { address: null, partial };
  const state = onlyText(partial.state);
  const city = onlyText(partial.city);
  const found = lookup(city, state);
  // The first two digits of the code are the UF: a code of another state is not this city's.
  const ufPrefix = found?.code.slice(0, 2);
  const given = onlyText(partial.cityCode);
  const cityCode = given
    ? /^\d{7}$/.test(given) && (!ufPrefix || given.startsWith(ufPrefix))
      ? given
      : ''
    : (found?.code ?? '');
  const street = onlyText(partial.street);
  const number = onlyText(partial.number);
  const complement = onlyText(partial.complement);
  const district = onlyText(partial.district);
  const zip = onlyText(partial.zip).replace(/\D/g, '');
  const complete =
    within(street, 2, 60) &&
    within(number, 1, 60) &&
    complement.length <= 60 &&
    within(district, 2, 60) &&
    zip.length === 8 &&
    within(city, 2, 60) &&
    /^[A-Z]{2}$/.test(state) &&
    cityCode !== '';
  return {
    partial: { ...partial, ...(cityCode ? { cityCode } : {}) },
    address: complete
      ? {
          street,
          number,
          ...(complement ? { complement } : {}),
          district,
          zip,
          cityCode,
          city: found?.code === cityCode ? found.name : city,
          state,
        }
      : null,
  };
}

/** Splits `total` over `weights` in whole cents; the last items take the rounding leftovers. */
function spread(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  let done = 0;
  let weightDone = 0;
  return weights.map((weight) => {
    weightDone += weight;
    const upTo = sum > 0 ? Math.round((total * weightDone) / sum) : 0;
    const share = upTo - done;
    done = upTo;
    return share;
  });
}

const quantityOf = (item: NormalizedOperation['items'][number]): number =>
  item.soldQuantity ?? item.quantity;

interface Priced {
  quantity: number;
  unitPrice: number | null;
  totalCents: number | null;
}

interface SaleValues {
  paidCents: number;
  freightCents: number;
  otherCents: number;
  discountCents: number;
}

/** The values of the sale as they stand: what the client typed over what the platform sent. */
function valuesOf(snapshot: NormalizedOperation): SaleValues {
  const override = snapshot.productOverride;
  return {
    paidCents:
      override?.paidCents ?? snapshot.paidCents ?? snapshot.amountCents,
    freightCents: override?.freightCents ?? snapshot.freightCents ?? 0,
    otherCents: override?.otherCents ?? 0,
    discountCents: override?.discountCents ?? snapshot.discountCents,
  };
}

/**
 * The price of each item. A single item without a unit price (Monetizze) is worth what was paid,
 * less freight and other charges, plus the discount; with several items there is no way to tell.
 */
function priced(snapshot: NormalizedOperation, values: SaleValues): Priced[] {
  const base =
    values.paidCents -
    values.freightCents -
    values.otherCents +
    values.discountCents;
  return snapshot.items.map((item) => {
    const quantity = quantityOf(item);
    if (item.unitPriceCents !== undefined)
      return {
        quantity,
        unitPrice: new Decimal(item.unitPriceCents).div(100).toNumber(),
        totalCents: new Decimal(item.unitPriceCents)
          .times(quantity)
          .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
          .toNumber(),
      };
    if (snapshot.items.length !== 1 || base <= 0 || !(quantity > 0))
      return { quantity, unitPrice: null, totalCents: null };
    return {
      quantity,
      unitPrice: new Decimal(base)
        .div(100)
        .div(quantity)
        .toDecimalPlaces(10, Decimal.ROUND_HALF_UP)
        .toNumber(),
      totalCents: base,
    };
  });
}

/**
 * The discount of each item. Eduzz does not say whether its price already has the coupon off, so the
 * total decides: the discount only goes on the note when that is what makes it equal what was paid.
 */
function discountsOf(
  snapshot: NormalizedOperation,
  totals: number[],
  extra: number,
  paid: number,
): number[] {
  const typed = snapshot.productOverride?.discountCents;
  if (typed !== undefined) return spread(typed, totals);
  const gross = totals.reduce((a, b) => a + b, 0);
  if (snapshot.discountCents > 0) return spread(snapshot.discountCents, totals);
  const perItem = snapshot.items.map((item) => item.discountCents ?? 0);
  const off = perItem.reduce((a, b) => a + b, 0);
  if (off > 0 && gross + extra !== paid && gross - off + extra === paid)
    return perItem;
  return totals.map(() => 0);
}

const missingFiscalFields = (
  product: CatalogProduct,
  interstate: boolean | null,
): string[] => {
  const missing: string[] = [];
  if (!onlyText(product.code ?? undefined)) missing.push('code');
  if (!/^\d{8}$/.test(product.ncm ?? '')) missing.push('ncm');
  if (!onlyText(product.unit ?? undefined)) missing.push('unit');
  if (interstate === false && !/^5\d{3}$/.test(product.cfop ?? ''))
    missing.push('cfop');
  if (interstate === true && !/^6\d{3}$/.test(product.cfopInterstate ?? ''))
    missing.push('cfopInterstate');
  return missing;
};

/** Everything the note of a sale would carry, complete or not: what the plan and the screen read. */
export function draftProductSale(
  snapshot: NormalizedOperation,
  context: ProductSaleContext,
): ProductSale {
  const override = snapshot.productOverride;
  const { address, partial } = addressOf(snapshot, context.municipalityByName);
  const uf = address?.state ?? partial?.state;
  const interstate =
    uf && context.companyUf ? uf !== context.companyUf.toUpperCase() : null;
  const values = valuesOf(snapshot);
  const { freightCents, otherCents, paidCents } = values;
  const prices = priced(snapshot, values);
  const known = prices.every((price) => price.totalCents !== null);
  const totals = prices.map((price) => price.totalCents ?? 0);
  const discounts = known
    ? discountsOf(snapshot, totals, freightCents + otherCents, paidCents)
    : totals.map(() => 0);
  const freights = spread(freightCents, totals);
  const others = spread(otherCents, totals);
  const items = snapshot.items.map((item, index): ProductSaleItem => {
    const linked = linkItem(
      item,
      override?.items?.[String(index)],
      context.links,
      context.products,
    );
    return {
      index,
      key: productKeyOf(item),
      name: item.description,
      externalProductId: item.externalProductId,
      sku: item.sku ?? null,
      ...prices[index],
      discountCents: discounts[index],
      freightCents: freights[index],
      otherCents: others[index],
      ...linked,
      missingFields: linked.product
        ? missingFiscalFields(linked.product, interstate)
        : [],
    };
  });
  const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
  const complete = known && items.length > 0;
  const productsCents = complete ? sum(totals) : null;
  const discountCents = sum(discounts);
  const totalCents =
    productsCents === null
      ? null
      : productsCents - discountCents + freightCents + otherCents;
  const accepted = override?.acceptedDifference;
  return {
    items,
    productsCents,
    discountCents: override?.discountCents ?? discountCents,
    freightCents,
    otherCents,
    totalCents,
    paidCents,
    differenceCents: totalCents === null ? null : totalCents - paidCents,
    differenceAccepted:
      accepted !== undefined &&
      accepted.totalCents === totalCents &&
      accepted.paidCents === paidCents,
    address,
    partialAddress: partial,
  };
}

/**
 * `tPag` of the NF-e for what the platform says was used. When it says nothing, 99 (other) with the
 * description NT 2020.006 requires for it (`xPag`, rejection 441): no method is made up.
 */
const PAYMENT_TYPES: Record<PaymentMethod, string> = {
  cash: '01',
  credit_card: '03',
  debit_card: '04',
  boleto: '15',
  pix: '17',
  bank_transfer: '18',
};
export const UNKNOWN_PAYMENT_DESCRIPTION =
  'Pago na plataforma de vendas (meio nao informado)';

function paymentOf(
  method: PaymentMethod | undefined,
  amount: number,
): NfePaymentInput {
  return method
    ? { tPag: PAYMENT_TYPES[method], amount }
    : { tPag: '99', amount, description: UNKNOWN_PAYMENT_DESCRIPTION };
}

/**
 * `indPres` 2 (sale over the internet): the sales these platforms report were made on their online
 * checkout. Without an intermediary chosen for the connection the note says there is none
 * (`indIntermed` 0, own site or channel).
 */
const IND_PRES_INTERNET = 2;

export interface ProductPlanInput
  extends Omit<PlanInput, 'now'>, ProductSaleContext {
  savedCustomer: KnownRecipient | null;
  /** The saved marketplace chosen for the connection. */
  intermediary: { cnpj: string; storeId: string } | null;
}

export type ProductEmissionPlan =
  | {
      kind: 'issue';
      ruleId: string | null;
      request: NfeInput;
      requestHash: string;
      idempotencyKey: string;
    }
  | { kind: 'blocked'; reason: BlockReason }
  | { kind: 'needs_attention'; reason: BlockReason };

const reais = (cents: number): number => Number((cents / 100).toFixed(2));
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function planProductInvoice(
  input: ProductPlanInput,
): ProductEmissionPlan {
  const { connection, operation, rules, savedCustomer } = input;
  const snap = operation.snapshot;
  const override = snap.productOverride;
  const attention = (reason: BlockReason): ProductEmissionPlan => ({
    kind: 'needs_attention',
    reason,
  });

  const blockedBy = commonBlockReason(input);
  if (blockedBy) return { kind: 'blocked', reason: blockedBy };
  if (!input.companyUf) return attention('company_not_ready');

  // The rules only carry the client's choices (e-mail, refund) here: a sale needs none.
  const selection = selectRule(rules, snap.items);
  if ('error' in selection && selection.error === 'ambiguous_rule')
    return attention('ambiguous_rule');
  const rule = 'rule' in selection ? selection.rule : null;

  const buyer = snap.customer;
  const taxId = buyer && !buyer.taxIdMasked ? buyer.taxId : null;
  if (!taxId || !/^([0-9]{11}|[0-9A-Z]{14})$/.test(taxId))
    return attention('customer_tax_id_missing');

  const sentName = buyer?.name?.trim() ?? '';
  const name = (
    sentName.length >= 3 ? sentName : (savedCustomer?.name ?? sentName)
  ).slice(0, 60);
  if (name.trim().length < 2) return attention('recipient_name_missing');

  // A person is a non-contributor unless the saved customer says otherwise; a company is never presumed.
  const indIeDest =
    override?.indIeDest ??
    savedCustomer?.indIeDest ??
    (taxId.length === 11 ? 9 : null);
  const stateRegistration =
    indIeDest === 1
      ? (override?.stateRegistration ?? savedCustomer?.stateRegistration)
      : null;
  if (indIeDest === null || (indIeDest === 1 && !stateRegistration))
    return attention('recipient_ie_missing');

  const sale = draftProductSale(snap, input);
  if (!sale.address) return attention('recipient_address_missing');
  if (sale.items.length === 0 || sale.items.some((item) => !item.product))
    return attention('product_link_missing');
  if (sale.items.some((item) => item.missingFields.length > 0))
    return attention('product_data_missing');
  if (
    sale.totalCents === null ||
    sale.totalCents <= 0 ||
    sale.items.some(
      (item) =>
        item.unitPrice === null || item.discountCents > (item.totalCents ?? 0),
    ) ||
    (sale.differenceCents !== 0 && !sale.differenceAccepted)
  )
    return attention('amount_mismatch');

  const interstate = sale.address.state !== input.companyUf.toUpperCase();
  const items = sale.items.map((item): NfeItemInput => {
    const product = item.product!;
    const tax = {
      ...(product.csosn ? { csosn: product.csosn } : {}),
      ...(product.origin !== null ? { origin: product.origin } : {}),
    };
    return {
      code: product.code!.trim(),
      ...(product.gtin ? { gtin: product.gtin } : {}),
      description: product.description,
      ncm: product.ncm!,
      ...(product.cest ? { cest: product.cest } : {}),
      cfop: (interstate ? product.cfopInterstate : product.cfop)!,
      unit: product.unit!,
      quantity: item.quantity,
      unitPrice: item.unitPrice!,
      ...(item.discountCents > 0
        ? { discount: reais(item.discountCents) }
        : {}),
      ...(item.freightCents > 0 ? { freight: reais(item.freightCents) } : {}),
      ...(item.otherCents > 0 ? { other: reais(item.otherCents) } : {}),
      ...(Object.keys(tax).length > 0 ? { tax } : {}),
    };
  });

  const email = buyer?.email?.trim() || savedCustomer?.email?.trim() || '';
  const usableEmail = email.length <= 60 && EMAIL.test(email) ? email : null;
  const request: NfeInput = {
    companyId: connection.companyId,
    indPres: IND_PRES_INTERNET,
    ...(input.intermediary
      ? {
          intermediary: {
            cnpj: input.intermediary.cnpj,
            id: input.intermediary.storeId,
          },
        }
      : {}),
    recipient: {
      taxId,
      name,
      indIeDest,
      ...(stateRegistration ? { stateRegistration } : {}),
      ...(usableEmail ? { email: usableEmail } : {}),
      address: sale.address,
    },
    items,
    payments: [paymentOf(snap.paymentMethod, reais(sale.totalCents))],
    externalId: snap.operationKey.slice(0, 255),
    sendEmail:
      (snap.sendEmailOverride ?? rule?.sendEmail ?? true) &&
      usableEmail !== null,
  };
  return {
    kind: 'issue',
    ruleId: rule?.id ?? null,
    request,
    requestHash: createHash('sha256')
      .update(canonicalJson(request))
      .digest('hex'),
    idempotencyKey: idempotencyKeyFor({
      tenantId: input.tenantId,
      environment: connection.environment,
      provider: input.provider,
      externalAccountId: connection.externalAccountId,
      operationKey: snap.operationKey,
    }),
  };
}
