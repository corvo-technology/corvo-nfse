import { Injectable } from '@nestjs/common';
import { normalizeTaxID } from '@/shared/tax-id';
import {
  ConnectorAuthError,
  ConnectorDataError,
  ConnectorTransientError,
  type IntegrationEnvironment,
} from '../../domain/connector';
import { wooviBaseUrl } from './woovi-hosts';

export interface WooviPayer {
  name: string | null;
  email: string | null;
  /** Digits (or the alphanumeric CNPJ) as Woovi returns them; null when the person has none. */
  taxId: string | null;
}

interface WooviTransactionPerson {
  name?: unknown;
  email?: unknown;
  taxID?: unknown;
}
interface WooviTransaction {
  endToEndId?: unknown;
  endToEndID?: unknown;
  charge?: { customer?: WooviTransactionPerson } | null;
  customer?: WooviTransactionPerson | null;
  payer?: WooviTransactionPerson | null;
}

const text = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value.trim() : null;

/** `taxID` is a string in the transaction and an object (`{ taxID, type }`) in some other resources. */
function taxIdOf(person: WooviTransactionPerson | null | undefined) {
  const raw = person?.taxID;
  const value =
    typeof raw === 'string'
      ? raw
      : raw && typeof raw === 'object'
        ? (raw as { taxID?: unknown }).taxID
        : null;
  // A masked document is no document.
  return typeof value === 'string' && !value.includes('*')
    ? (normalizeTaxID(value) ?? null)
    : null;
}

/** Calls to the Woovi API made with the client's own AppID, read-only: nothing here charges or changes anything. */
@Injectable()
export class WooviClient {
  constructor(private readonly fetchFn: typeof fetch = fetch) {}

  /**
   * The person behind a Pix, found by its `endToEndId` (`GET /api/v1/transaction/{id}`). The
   * answer only counts when it names that same `endToEndId`; the charge's customer comes first,
   * then the transaction's customer, then the payer, the first one that has a document.
   * Null when Woovi has no such transaction or it names nobody with a document.
   */
  async getPayerByEndToEndId(
    appId: string,
    environment: IntegrationEnvironment,
    endToEndId: string,
  ): Promise<WooviPayer | null> {
    const response = await this.call(
      appId,
      environment,
      `/api/v1/transaction/${encodeURIComponent(endToEndId)}`,
    );
    if (!response) return null;
    const body = (await response.json().catch(() => null)) as {
      transaction?: WooviTransaction | null;
    } | null;
    const transaction = body?.transaction;
    const answered =
      text(transaction?.endToEndId) ?? text(transaction?.endToEndID);
    if (!transaction || answered !== endToEndId) return null;
    for (const person of [
      transaction.charge?.customer,
      transaction.customer,
      transaction.payer,
    ]) {
      const taxId = taxIdOf(person);
      if (taxId)
        return {
          name: text(person?.name),
          email: text(person?.email),
          taxId,
        };
    }
    return null;
  }

  /** The response, or null on 404. */
  private async call(
    appId: string,
    environment: IntegrationEnvironment,
    path: string,
  ): Promise<Response | null> {
    let response: Response;
    try {
      response = await this.fetchFn(`${wooviBaseUrl(environment)}${path}`, {
        // Woovi takes the AppID itself in `Authorization`, with no scheme in front.
        headers: { Authorization: appId },
        signal: AbortSignal.timeout(8_000),
      });
    } catch {
      throw new ConnectorTransientError('Could not reach Woovi');
    }
    if (response.ok) return response;
    if (response.status === 404) return null;
    if (response.status === 401 || response.status === 403)
      throw new ConnectorAuthError('A Woovi recusou o AppID');
    if (response.status === 429 || response.status >= 500)
      throw new ConnectorTransientError(`Woovi answered ${response.status}`);
    throw new ConnectorDataError(`Woovi answered ${response.status}`);
  }
}
