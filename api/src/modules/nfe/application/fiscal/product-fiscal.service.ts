import { Injectable } from '@nestjs/common';
import { dhEmiFor } from '@/infra/external/nfe/sefaz/uf';
import type { Uf } from '@/modules/fiscal-core/domain/ports/authority.port';
import { Decimal } from '@/shared/types/money';
import { ibsCbsRequired } from '../../domain/builder/ibs-cbs.group';
import { IIbptTable } from '../../domain/fiscal/ibpt.port';
import {
  initialProductContext,
  ProductFiscalPipeline,
  type ItemOverrides,
  type ProductFiscalContext,
  type ProductFiscalItem,
  type ProductFiscalWarning,
} from '../../domain/fiscal/product-fiscal';
import type { NfeDraft } from '../../domain/nfe-draft';
import type { NfeItemInput, NfeItemTaxInput } from '../../domain/nfe-input';
import { centsToString, toCents } from '../../domain/totals';
import { nfeValidationFailed } from '../nfe-errors';
import { CompanySimplesProfileStep } from './steps/company-simples-profile.step';
import { IbptApproximateTaxesStep } from './steps/ibpt-approximate-taxes.step';
import { IbsCbsStep } from './steps/ibs-cbs.step';
import { IcmsSnStep } from './steps/icms-sn.step';
import { ProductTotalsStep } from './steps/product-totals.step';

/** What the customer sent over one item and the engine must respect. */
export function overridesOf(
  item: Pick<NfeItemInput, 'vTotTrib'> & { tax?: NfeItemTaxInput },
): ItemOverrides {
  const tax = item.tax;
  const money = (value: number): string => centsToString(toCents(value));
  const overrides: ItemOverrides = {};
  if (item.vTotTrib !== undefined) overrides.vTotTrib = toCents(item.vTotTrib);
  if (tax?.pCredSN !== undefined)
    overrides.pCredSN = new Decimal(tax.pCredSN).toFixed(4);
  if (tax?.vCredICMSSN !== undefined)
    overrides.vCredICMSSN = toCents(tax.vCredICMSSN);
  const icms500 = {
    ...(tax?.vBCSTRet !== undefined && { vBCSTRet: money(tax.vBCSTRet) }),
    ...(tax?.pST !== undefined && { pST: new Decimal(tax.pST).toFixed(4) }),
    ...(tax?.vICMSSubstituto !== undefined && {
      vICMSSubstituto: money(tax.vICMSSubstituto),
    }),
    ...(tax?.vICMSSTRet !== undefined && { vICMSSTRet: money(tax.vICMSSTRet) }),
  };
  if (Object.keys(icms500).length > 0) overrides.icms500 = icms500;
  return overrides;
}

/** Value of the operation of an item, in cents: goods + freight + insurance + other - discount. */
export const baseCentsOf = (amounts: {
  vProd: number;
  vFrete: number;
  vSeg: number;
  vOutro: number;
  vDesc: number;
}): number =>
  amounts.vProd +
  amounts.vFrete +
  amounts.vSeg +
  amounts.vOutro -
  amounts.vDesc;

export interface ProductFiscalParams {
  uf: Uf;
  crt: number | null;
  /** Credit rate of the company, percent as text. */
  companyPCredSN: string | null;
  items: ProductFiscalItem[];
  now?: Date;
}

/**
 * The product fiscal engine (Simples Nacional): company profile, IBPT approximate taxes, ICMS SN
 * (CSOSN 101 credit and 500), IBS/CBS and the totals, in this order. The same run serves the
 * preview (`POST /v1/invoices/calculate`) and the preparation of every NF-e and NFC-e.
 */
@Injectable()
export class ProductFiscalService {
  private readonly pipeline: ProductFiscalPipeline;

  constructor(table: IIbptTable) {
    this.pipeline = new ProductFiscalPipeline([
      new CompanySimplesProfileStep(),
      new IbptApproximateTaxesStep(table),
      new IcmsSnStep(),
      new IbsCbsStep(),
      new ProductTotalsStep(),
    ]);
  }

  run(params: ProductFiscalParams): Promise<ProductFiscalContext> {
    const dhEmi = dhEmiFor(params.uf, params.now ?? new Date());
    return this.pipeline.execute(
      initialProductContext({
        uf: params.uf,
        crt: params.crt,
        issueDate: dhEmi.slice(0, 10),
        ibsCbsRequired: ibsCbsRequired(dhEmi),
        companyPCredSN: params.companyPCredSN,
        items: params.items,
      }),
    );
  }

  /**
   * The draft with the fiscal fields of every item filled (what the XML and the stored note carry).
   * What the customer sent in `inputs` wins; a problem (CSOSN 101 without a rate) is a 422.
   */
  async enrich(
    draft: NfeDraft,
    inputs: readonly Pick<NfeItemInput, 'vTotTrib' | 'tax'>[],
    settings: { pCredSN: string | null },
  ): Promise<{ draft: NfeDraft; warnings: ProductFiscalWarning[] }> {
    const result = await this.run({
      uf: draft.issuer.uf as Uf,
      crt: draft.issuer.crt,
      companyPCredSN: settings.pCredSN,
      items: draft.items.map((item, index) => ({
        nItem: item.nItem,
        ncm: item.ncm,
        origin: item.tax.origin,
        csosn: item.tax.csosn,
        baseCents: baseCentsOf(item.amounts),
        overrides: overridesOf(inputs[index] ?? {}),
      })),
    });
    if (result.issues.length > 0) throw nfeValidationFailed([...result.issues]);
    return {
      draft: {
        ...draft,
        items: draft.items.map((item, index) => ({
          ...item,
          calc: result.calc[index],
        })),
      },
      warnings: [...result.warnings],
    };
  }
}
