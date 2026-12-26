import {
  withIssue,
  type ProductFiscalContext,
  type ProductFiscalStep,
} from '../../../domain/fiscal/product-fiscal';

/**
 * First step: the product engine only knows the Simples Nacional (CRT 1) and the MEI (CRT 4). A
 * company whose CRT is not known yet (a preview made before the NF-e settings) goes on as Simples,
 * which is the only regime the NF-e of Corvo issues.
 */
export class CompanySimplesProfileStep implements ProductFiscalStep {
  readonly name = 'company-simples-profile';

  run(context: ProductFiscalContext): Promise<ProductFiscalContext> {
    return Promise.resolve(this.apply(context));
  }

  private apply(context: ProductFiscalContext): ProductFiscalContext {
    if (context.crt === null || context.crt === 1 || context.crt === 4)
      return context;
    return withIssue(context, {
      field: 'company.crt',
      code: 'PRODUCT_REGIME_UNSUPPORTED',
      message:
        'The product tax calculation is only for companies of the Simples Nacional or MEI',
    });
  }
}
