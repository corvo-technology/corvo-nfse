export const TEST_INVOICE_RETENTION = 'TEST_INVOICE_RETENTION';

/**
 * Purges old invoices of the test (homologação) environment, with everything that belongs to them.
 * `enabled` false is a dry run: it only counts and logs.
 */
export interface ITestInvoiceRetention {
  purge(enabled: boolean, now: Date, keepDays: number): Promise<void>;
}
