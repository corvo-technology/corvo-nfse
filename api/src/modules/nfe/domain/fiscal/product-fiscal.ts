import type { Icms500Info, NfeItemCalc } from '../nfe-item';

/**
 * Product fiscal engine (Simples Nacional): a small pipeline in the style of the NFS-e one
 * (`FiscalPipeline`): ordered steps, each takes the context and returns the next one, a step that
 * finds a problem adds an issue and the pipeline stops. Money is in whole cents, never a float.
 */

/** What the customer sent over an item: always wins over what the engine would fill. */
export interface ItemOverrides {
  /** `vTotTrib`, in cents. */
  vTotTrib?: number;
  /** `pCredSN`, percent as text. */
  pCredSN?: string;
  /** `vCredICMSSN`, in cents. */
  vCredICMSSN?: number;
  icms500?: Partial<Icms500Info>;
}

export interface ProductFiscalItem {
  nItem: number;
  ncm: string;
  /** `orig` 0 to 8. */
  origin: number;
  csosn: string;
  /**
   * Value of the operation of the item, in cents: goods + freight + insurance + other - discount.
   * The IBPT rates and the Simples credit are applied over it.
   */
  baseCents: number;
  overrides: ItemOverrides;
}

export interface ProductFiscalWarning {
  code: string;
  message: string;
  /** Absent when the warning is about the whole note. */
  nItem?: number;
}

export interface ProductFiscalIssue {
  field: string;
  code: string;
  message: string;
}

export interface ProductFiscalTotals {
  /** Sum of the values of the items that have `vTotTrib`, in cents; null when none has. */
  vTotTrib: number | null;
  /** `vTotTrib` over the value of those items, 2 places. */
  vTotTribPercent: string | null;
  /** Sum of `vCredICMSSN`, in cents. */
  vCredICMSSN: number;
  /** Total of the IBS/CBS group: null while the group is not required. */
  ibsCbs: Record<string, unknown> | null;
}

export interface ProductFiscalContext {
  /** UF of the issuer: the IBPT table is the one of its state. */
  readonly uf: string;
  /** Issuer's CRT (1 Simples, 4 MEI); null when not known yet (a preview before the settings). */
  readonly crt: number | null;
  /** `YYYY-MM-DD` of the issue, in the issuer's civil time. */
  readonly issueDate: string;
  /** Whether the NF-e must carry the IBS/CBS group on `issueDate` (see `ibsCbsRequired`). */
  readonly ibsCbsRequired: boolean;
  /** Credit rate of the company (percent as text), for CSOSN 101. */
  readonly companyPCredSN: string | null;
  readonly items: readonly ProductFiscalItem[];
  /** One entry per item, filled by the steps (same order as `items`). */
  readonly calc: readonly NfeItemCalc[];
  /** IBS/CBS of each item; null while the group is not required. */
  readonly ibsCbs: readonly (Record<string, unknown> | null)[];
  readonly warnings: readonly ProductFiscalWarning[];
  readonly issues: readonly ProductFiscalIssue[];
  readonly totals: ProductFiscalTotals | null;
}

export const emptyItemCalc = (): NfeItemCalc => ({
  approximateTaxes: null,
  vTotTrib: null,
  pCredSN: null,
  vCredICMSSN: null,
  icms500: null,
});

export function initialProductContext(
  input: Pick<
    ProductFiscalContext,
    'uf' | 'crt' | 'issueDate' | 'ibsCbsRequired' | 'companyPCredSN' | 'items'
  >,
): ProductFiscalContext {
  return {
    ...input,
    calc: input.items.map(emptyItemCalc),
    ibsCbs: input.items.map(() => null),
    warnings: [],
    issues: [],
    totals: null,
  };
}

export interface ProductFiscalStep {
  readonly name: string;
  run(context: ProductFiscalContext): Promise<ProductFiscalContext>;
}

/** Replaces the calc of one item (the context is never mutated). */
export function withCalc(
  context: ProductFiscalContext,
  index: number,
  patch: Partial<NfeItemCalc>,
): ProductFiscalContext {
  return {
    ...context,
    calc: context.calc.map((calc, i) =>
      i === index ? { ...calc, ...patch } : calc,
    ),
  };
}

export const withWarning = (
  context: ProductFiscalContext,
  warning: ProductFiscalWarning,
): ProductFiscalContext => ({
  ...context,
  warnings: [...context.warnings, warning],
});

export const withIssue = (
  context: ProductFiscalContext,
  issue: ProductFiscalIssue,
): ProductFiscalContext => ({
  ...context,
  issues: [...context.issues, issue],
});

export class ProductFiscalPipeline {
  constructor(private readonly steps: readonly ProductFiscalStep[]) {
    const seen = new Set<string>();
    for (const step of steps) {
      if (seen.has(step.name))
        throw new Error(`Duplicate product fiscal step name: ${step.name}`);
      seen.add(step.name);
    }
  }

  /** Runs the steps in order and stops at the first one that leaves an issue. */
  async execute(initial: ProductFiscalContext): Promise<ProductFiscalContext> {
    let context = initial;
    for (const step of this.steps) {
      context = await step.run(context);
      if (context.issues.length > 0) break;
    }
    return context;
  }
}
