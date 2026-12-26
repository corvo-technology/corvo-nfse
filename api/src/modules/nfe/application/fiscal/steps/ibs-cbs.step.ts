import {
  withWarning,
  type ProductFiscalContext,
  type ProductFiscalStep,
} from '../../../domain/fiscal/product-fiscal';

/**
 * IBS/CBS of the products. It follows what the NF-e builder does for the date (`ibsCbsRequired`):
 * while no technical note requires the group, there is nothing to calculate and every item keeps
 * `ibsCbs: null`. When the date requires it, the builder cannot write the group yet, so this step
 * says so instead of inventing values; the calculation by NCM/cClassTrib through the official RTC
 * calculator is plugged in here when the layout is released.
 */
export class IbsCbsStep implements ProductFiscalStep {
  readonly name = 'ibs-cbs';

  run(context: ProductFiscalContext): Promise<ProductFiscalContext> {
    return Promise.resolve(this.apply(context));
  }

  private apply(context: ProductFiscalContext): ProductFiscalContext {
    if (!context.ibsCbsRequired) return context;
    return withWarning(context, {
      code: 'IBS_CBS_NOT_SUPPORTED',
      message:
        'The IBS/CBS group is required on this date, but Corvo does not calculate it for products yet',
    });
  }
}
