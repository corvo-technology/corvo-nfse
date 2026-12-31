/** The SEFAZ refused the cancellation of an NF-e or NFC-e (past the legal window, for example). */
export const NFE_CANCELLATION_REJECTED = 'nfe.cancellation_rejected';

export interface NfeCancellationRejected {
  name: typeof NFE_CANCELLATION_REJECTED;
  tenantId: string;
  documentId: string;
}
