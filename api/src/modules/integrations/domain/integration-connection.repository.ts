import type {
  ConnectionState,
  IntegrationConnection,
} from './integration-connection';

/** The columns a state-guarded write may change. */
export type ConnectionChanges = Partial<
  Pick<
    IntegrationConnection,
    | 'state'
    | 'credentialsEnc'
    | 'externalAccountId'
    | 'noteType'
    | 'nfeMarketplaceId'
    | 'updatedAt'
  >
>;

export abstract class IIntegrationConnectionRepository {
  abstract insert(
    connection: IntegrationConnection,
  ): Promise<IntegrationConnection>;
  abstract update(
    connection: IntegrationConnection,
  ): Promise<IntegrationConnection>;
  /**
   * Changes only `changes`, and only while the row is still in one of `expected` states (and, when
   * given, still holds `expectedCredentialsEnc`). Returns the new row, or null when somebody got
   * there first, so a stale copy can never bring a disconnected connection back.
   */
  abstract updateIf(
    id: string,
    tenantId: string,
    expected: ConnectionState[],
    changes: ConnectionChanges,
    expectedCredentialsEnc?: string,
  ): Promise<IntegrationConnection | null>;
  abstract findById(
    id: string,
    tenantId: string,
  ): Promise<IntegrationConnection | null>;
  abstract listByTenant(tenantId: string): Promise<IntegrationConnection[]>;
  /** Runs as the system: the inbound endpoint knows no tenant yet. */
  abstract findByPublicId(
    publicId: string,
  ): Promise<IntegrationConnection | null>;
}
