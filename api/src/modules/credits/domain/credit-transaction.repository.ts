import type { DocumentRef } from '@/modules/fiscal-core/domain/document-type';
import { CursorPage, CursorQuery } from '@/shared/http/pagination';
import {
  CreateCreditTransaction,
  CreditTransaction,
} from './credit-transaction';

export abstract class ICreditTransactionRepository {
  abstract listPage(
    tenantId: string,
    options: CursorQuery,
  ): Promise<CursorPage<CreditTransaction>>;
  abstract findByTenantId(
    tenantId: string,
    offset?: number,
    limit?: number,
  ): Promise<CreditTransaction[]>;
  /**
   * Persist a new credit transaction. Returns the same aggregate that was
   * passed in (no read-after-write). The aggregate already carries its id.
   */
  abstract save(
    transaction: CreateCreditTransaction,
    tenantId: string,
  ): Promise<CreditTransaction>;
  abstract calculateBalance(tenantId: string): Promise<number>;
  /** Spendable avulso + bonus notes only (the plan allowance is not part of it). */
  abstract calculateAvulsoBalance(tenantId: string): Promise<number>;
  /** The purchase credit of one payment (`stripe:<ref>`, `woovi:<ref>`), if it was ever granted. */
  abstract findPurchaseByPaymentRef(
    tenantId: string,
    paymentRef: string,
  ): Promise<CreditTransaction | null>;
  /** Sum of the adjustments already linked to a transaction (zero or negative). */
  abstract sumAdjustmentsOf(
    tenantId: string,
    transactionId: string,
  ): Promise<number>;
  /**
   * Find a reservation by the associated invoice ID.
   */
  abstract findByReservedInvoiceId(
    invoiceId: string,
    tenantId: string,
  ): Promise<CreditTransaction | null>;
  /** The live reservation of a fiscal document, whatever its type. */
  abstract findByReservedDocument(
    ref: DocumentRef,
  ): Promise<CreditTransaction | null>;
  /**
   * Confirm a reservation (mark it as no longer a reservation).
   */
  abstract confirm(id: string, tenantId: string): Promise<void>;
  /**
   * Cancel a reservation (mark it as cancelled).
   */
  abstract cancelReservation(id: string, tenantId: string): Promise<void>;
}
