import type {
  CustomerMemoryScope,
  CustomerRef,
  RememberedCustomer,
} from './customer-memory';

/**
 * Which customer an external reference of a connection (a subscription, a customer id)
 * belongs to, so the next charge of it needs no data from the client. One row per
 * (workspace, connection, environment, kind, value); the last confirmation wins.
 */
export abstract class ICustomerMemoryRepository {
  /** What is remembered for these references (one entry per reference that has one). */
  abstract find(
    scope: CustomerMemoryScope,
    refs: CustomerRef[],
  ): Promise<RememberedCustomer[]>;

  /**
   * Saves the customer of a confirmed sale for each reference. Returns the references
   * that are new or now point to another document (so waiting sales can be re-examined).
   */
  abstract remember(
    scope: CustomerMemoryScope,
    refs: CustomerRef[],
    customer: { taxId: string; email: string | null },
  ): Promise<CustomerRef[]>;
}
