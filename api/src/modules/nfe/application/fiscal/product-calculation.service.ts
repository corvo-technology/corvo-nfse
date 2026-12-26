import { Inject, Injectable } from '@nestjs/common';
import { isUf } from '@/infra/external/nfe/sefaz/uf';
import { CompanyService } from '@/modules/company/application/company.service';
import { ICompanyNfeSettingsRepository } from '@/modules/company/domain/company-nfe-settings.repository';
import {
  NFE_SETTINGS_DEFAULTS,
  crtForRegime,
} from '@/modules/company/domain/nfe-settings';
import type { ExecutionEnvironment } from '@/shared/domain/execution-environment';
import type { NfeItemInput } from '../../domain/nfe-input';
import type { NfeDraft } from '../../domain/nfe-draft';
import { applyTaxDefaults } from '../../domain/tax-defaults';
import { csosnIssue } from '../../domain/validators/csosn.validator';
import { ncmValidator } from '../../domain/validators/ncm.validator';
import { centsToString, computeTotals } from '../../domain/totals';
import { nfeConfigurationError, nfeValidationFailed } from '../nfe-errors';
import {
  baseCentsOf,
  overridesOf,
  ProductFiscalService,
} from './product-fiscal.service';

/** What the preview takes: the items of the emission, with only what the tax needs required. */
export interface ProductCalculationInput {
  companyId: string;
  /** Which note the preview is for; the credit of CSOSN 101 only fits a NF-e to an ICMS contributor. */
  type?: 'nfe' | 'nfce';
  recipient?: { indIeDest?: number };
  items: (Pick<NfeItemInput, 'ncm' | 'cfop' | 'quantity' | 'unitPrice'> &
    Partial<NfeItemInput> & { origin?: number })[];
}

export interface ProductCalculationWarning {
  code: string;
  message: string;
}

export interface ProductCalculationItem {
  nItem: number;
  vProd: string;
  /** Approximate taxes of the item (`vTotTrib`): the customer's value, or the IBPT total. */
  vTotTrib: string | null;
  icmsSn: { csosn: string; pCredSN?: string; vCredICMSSN?: string };
  approximateTaxes: {
    federal: string;
    state: string;
    municipal: string;
    total: string;
    percent: string;
    source: 'IBPT';
    version: string;
  } | null;
  /** The IBS/CBS of the item; null while the NF-e does not require the group. */
  ibsCbs: Record<string, unknown> | null;
  warnings: ProductCalculationWarning[];
}

export interface ProductCalculation {
  items: ProductCalculationItem[];
  totals: {
    vProd: string;
    vTotTrib: string | null;
    vTotTribPercent: string | null;
    vCredICMSSN: string;
    ibsCbs: Record<string, unknown> | null;
  };
  warnings: ProductCalculationWarning[];
}

/**
 * The same NCM check as the emission and the dry-run, and the CFOP format (the destination is
 * unknown here, so only the 4 digits): a preview of a note that could never be issued is a 422.
 */
async function itemFormatIssues(
  items: ProductCalculationInput['items'],
  environment: ExecutionEnvironment,
) {
  return [
    ...(await ncmValidator.validate(
      {
        items: items.map((item) => ({ ncm: item.ncm.trim() })),
      } as unknown as NfeDraft,
      { environment },
    )),
    ...items.flatMap((item, index) =>
      /^\d{4}$/.test(item.cfop.trim())
        ? []
        : [
            {
              field: `items[${index}].cfop`,
              code: 'CFOP_INVALID',
              message: 'The CFOP must have 4 digits',
            },
          ],
    ),
  ];
}

/**
 * The credit of CSOSN 101 only fits a buyer that pays ICMS: a NFC-e (consumer) or a NF-e to a
 * non-contributor (`indIeDest` 9) with it is a warning, never a block.
 */
function nonContributorWarning(
  input: ProductCalculationInput,
  taxes: readonly { csosn: string }[],
): ProductCalculationWarning[] {
  const consumer =
    input.type === 'nfce' ||
    (input.type === 'nfe' && input.recipient?.indIeDest === 9);
  if (!consumer || !taxes.some((tax) => tax.csosn === '101')) return [];
  return [
    {
      code: 'CSOSN_101_NON_CONTRIBUTOR',
      message:
        'O crédito do Simples (CSOSN 101) só vale para comprador contribuinte de ICMS; para consumidor final use CSOSN 102',
    },
  ];
}

/** The same CSOSN rules as the emission, the MEI ones included (rejection 782). */
function csosnIssues(
  taxes: readonly { csosn: string }[],
  crt: number | null,
  type: ProductCalculationInput['type'],
) {
  const issuer = {
    crt,
    model: type === 'nfce' ? (65 as const) : (55 as const),
  };
  return taxes.flatMap((tax, index) => {
    const issue = csosnIssue(tax.csosn, `items[${index}].tax.csosn`, issuer);
    return issue ? [issue] : [];
  });
}

/**
 * `POST /v1/invoices/calculate` with `type: "nfe"` or `"nfce"`: the same engine the emission runs,
 * on the items as they stand, without numbering, charging or writing anything. It is a preview, so
 * it asks less than an emission: the company only needs a UF (the IBPT table is the one of its
 * state), not a ready NF-e setup, and the items need no code, description or payment.
 */
@Injectable()
export class ProductCalculationService {
  constructor(
    private readonly companies: CompanyService,
    @Inject(ICompanyNfeSettingsRepository)
    private readonly settingsRepository: ICompanyNfeSettingsRepository,
    private readonly productFiscal: ProductFiscalService,
  ) {}

  async calculate(
    tenantId: string,
    environment: ExecutionEnvironment,
    input: ProductCalculationInput,
  ): Promise<ProductCalculation> {
    const company = await this.companies.findById(
      input.companyId,
      tenantId,
      environment,
    );
    const settings = await this.settingsRepository.find(
      input.companyId,
      tenantId,
    );
    const uf = company.addressState?.trim().toUpperCase() ?? '';
    if (!isUf(uf))
      throw nfeConfigurationError({
        code: 'COMPANY_NFE_INCOMPLETE',
        message: 'Complete o cadastro da empresa para emitir NF-e',
        details: { missing: ['address_state'] },
      });

    const formatIssues = await itemFormatIssues(input.items, environment);
    if (formatIssues.length > 0) throw nfeValidationFailed(formatIssues);

    const items = input.items.map((item) => ({
      ...item,
      tax: { ...item.tax, origin: item.tax?.origin ?? item.origin },
    }));
    const taxes = applyTaxDefaults(items, {
      ...NFE_SETTINGS_DEFAULTS,
      ...(settings ?? {}),
    });
    // A preview made before the NF-e settings (or with no CRT stored) takes the CRT of the tax
    // regime, as the stored settings do, so the MEI rules apply to a MEI company all the same.
    const crt =
      settings?.crt ??
      crtForRegime(
        (await this.companies.currentRegime(input.companyId, tenantId))
          .taxRegime,
      );
    const unsupported = csosnIssues(taxes, crt, input.type);
    if (unsupported.length > 0) throw nfeValidationFailed(unsupported);

    const totals = computeTotals(items);
    const result = await this.productFiscal.run({
      uf,
      crt,
      companyPCredSN: settings?.pCredSN ?? null,
      items: items.map((item, index) => ({
        nItem: index + 1,
        ncm: item.ncm.trim(),
        origin: taxes[index].origin,
        csosn: taxes[index].csosn,
        baseCents: baseCentsOf(totals.items[index]),
        overrides: overridesOf(item),
      })),
    });
    if (result.issues.length > 0) throw nfeValidationFailed([...result.issues]);

    const outcome = result.totals;
    return {
      items: result.items.map((item, index) => {
        const calc = result.calc[index];
        const approximate = calc.approximateTaxes;
        return {
          nItem: item.nItem,
          vProd: centsToString(totals.items[index].vProd),
          vTotTrib: calc.vTotTrib,
          icmsSn: {
            csosn: item.csosn,
            ...(calc.pCredSN !== null && { pCredSN: calc.pCredSN }),
            ...(calc.vCredICMSSN !== null && {
              vCredICMSSN: calc.vCredICMSSN,
            }),
          },
          approximateTaxes: approximate && {
            federal: approximate.federal,
            state: approximate.state,
            municipal: approximate.municipal,
            total: approximate.total,
            percent: approximate.percent,
            source: approximate.source,
            version: approximate.version,
          },
          ibsCbs: result.ibsCbs[index],
          warnings: result.warnings
            .filter((w) => w.nItem === item.nItem)
            .map(({ code, message }) => ({ code, message })),
        };
      }),
      totals: {
        vProd: centsToString(totals.vProd),
        vTotTrib:
          outcome?.vTotTrib == null ? null : centsToString(outcome.vTotTrib),
        vTotTribPercent: outcome?.vTotTribPercent ?? null,
        vCredICMSSN: centsToString(outcome?.vCredICMSSN ?? 0),
        ibsCbs: outcome?.ibsCbs ?? null,
      },
      warnings: [
        ...result.warnings
          .filter((w) => w.nItem === undefined)
          .map(({ code, message }) => ({ code, message })),
        ...nonContributorWarning(input, taxes),
      ],
    };
  }
}
