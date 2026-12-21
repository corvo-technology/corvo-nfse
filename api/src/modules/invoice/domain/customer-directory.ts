import { ConflictException } from '@nestjs/common';
import type { ExecutionEnvironment } from '@/shared/domain/execution-environment';
import type { ForeignCustomer } from './foreign-customer';

/** Address of a customer, as the NF-e recipient needs it. `cityCode` is the IBGE code (7 digits). */
export interface CustomerAddress {
  street: string;
  number: string;
  complement: string | null;
  district: string;
  zip: string;
  cityCode: string;
  city: string;
  state: string;
}

/** The NF-e recipient data a saved customer keeps (all optional: an NFS-e customer has none). */
export interface CustomerNfeData {
  address?: CustomerAddress | null;
  /** 1 contributor, 2 exempt, 9 non-contributor. */
  indIeDest?: 1 | 2 | 9 | null;
  stateRegistration?: string | null;
}

/** A customer (tomador) remembered from an accepted invoice, so the next one needs only the CPF/CNPJ. */
export interface SavedCustomer {
  id: string;
  /** CPF (11) or CNPJ (14), without punctuation. Null for a customer abroad (see `foreign`). */
  taxId: string | null;
  /** A customer abroad: NIF (or why it has none), country and address abroad. Null for a Brazilian one. */
  foreign: ForeignCustomer | null;
  name: string;
  email: string | null;
  address: CustomerAddress | null;
  indIeDest: 1 | 2 | 9 | null;
  stateRegistration: string | null;
  lastUsedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

/** An edit would make the customer equal to another saved one (e.g. same country and name abroad, without NIF). 409. */
export class CustomerAlreadyExistsError extends ConflictException {
  constructor() {
    super({
      code: 'CUSTOMER_ALREADY_EXISTS',
      message:
        'Já existe outro cliente salvo com esse país e esse nome. / Another saved customer already has this country and name.',
    });
    this.name = 'CustomerAlreadyExistsError';
  }
}

/** A saved customer is found by its CPF/CNPJ, or by `id` (the only handle of a customer abroad). */
export type CustomerKey = { taxId: string } | { id: string };

export interface CustomerScope {
  tenantId: string;
  environment: ExecutionEnvironment;
}

export interface CustomerListFilter {
  /** Matches the name or the e-mail (any part, case-insensitive) or the start of the document. */
  search?: string;
}

export interface CustomerListResult {
  items: SavedCustomer[];
  total: number;
}

/** DPS `xNome` (TSNomeRazaoSocial) holds up to 300 characters. */
export const CUSTOMER_NAME_MAX = 300;

/**
 * Customers saved per workspace and environment. One row per document; `test` and `live`
 * never mix, and neither do workspaces (PostgreSQL row level security).
 */
export abstract class CustomerDirectory {
  abstract find(
    scope: CustomerScope,
    key: CustomerKey | string,
  ): Promise<SavedCustomer | null>;

  /** Customers with this e-mail (compared without case and spaces), up to `limit`. */
  abstract findByEmail(
    scope: CustomerScope,
    email: string,
    limit: number,
  ): Promise<SavedCustomer[]>;

  /**
   * Saves the customer of an accepted invoice. Automatic sources (invoices, imports,
   * schedules, integrations) only create the customer or fill an empty field: a saved name,
   * email, address or state registration is never replaced. Only `update` (an explicit edit) changes existing values.
   */
  abstract remember(
    scope: CustomerScope,
    customer: {
      taxId: string;
      name: string;
      email?: string | null;
    } & CustomerNfeData,
  ): Promise<void>;

  /**
   * Saves the customer abroad of an accepted invoice, with the same fill-only rule as `remember`.
   * Identity: country + NIF; without a NIF, country + name (trimmed, case-insensitive).
   */
  abstract rememberForeign(
    scope: CustomerScope,
    customer: { name: string; email?: string | null; foreign: ForeignCustomer },
  ): Promise<void>;

  abstract list(
    scope: CustomerScope,
    filter: CustomerListFilter,
    page: { limit: number; offset: number },
  ): Promise<CustomerListResult>;

  /** Changes only the fields sent. Returns null when the customer does not exist. */
  abstract update(
    scope: CustomerScope,
    key: CustomerKey | string,
    change: { name?: string; email?: string | null } & CustomerNfeData,
  ): Promise<SavedCustomer | null>;

  /** Removes the saved customer; issued invoices are not touched. */
  abstract remove(
    scope: CustomerScope,
    key: CustomerKey | string,
  ): Promise<boolean>;
}
