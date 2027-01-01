import type { NfceCard } from './nfe-document';

/**
 * What the customer sends to `POST /v1/invoices` (`type: "nfe"`) and `POST /v1/invoices/validate`, already parsed by the
 * DTO (camelCase). Money and quantities arrive as JSON numbers and are read with `Decimal` from
 * their shortest text form, never through float arithmetic.
 */
export interface NfeAddressInput {
  street: string;
  number: string;
  complement?: string | null;
  district: string;
  zip: string;
  cityCode: string;
  city: string;
  state: string;
}

export interface NfeRecipientInput {
  taxId: string;
  name: string;
  indIeDest: number;
  stateRegistration?: string | null;
  email?: string | null;
  address: NfeAddressInput;
}

export interface NfeItemTaxInput {
  origin?: number;
  csosn?: string;
  pisCst?: string;
  cofinsCst?: string;
  /** CSOSN 101: credit rate (percent) and value; left out, the company rate and item value x rate. */
  pCredSN?: number;
  vCredICMSSN?: number;
  /** CSOSN 500, informational: only what the customer sends goes to the XML. */
  vBCSTRet?: number;
  pST?: number;
  vICMSSubstituto?: number;
  vICMSSTRet?: number;
}

export interface NfeItemInput {
  code: string;
  gtin?: string | null;
  description: string;
  ncm: string;
  cest?: string | null;
  cfop: string;
  unit: string;
  quantity: number;
  unitPrice: number;
  discount?: number;
  freight?: number;
  insurance?: number;
  other?: number;
  /** Approximate taxes of the item; left out, the IBPT table fills it. */
  vTotTrib?: number;
  tax?: NfeItemTaxInput;
}

export interface NfePaymentInput {
  tPag: string;
  amount: number;
  /** `xPag`, only with `tPag` 99. */
  description?: string;
  /** Cards, PIX and other electronic payments; left out, `tPag` 03, 04 and 17 get `tpIntegra` 2. */
  card?: Partial<NfceCard>;
}

/** The platform of a marketplace sale (`infIntermed`). */
export interface NfeIntermediaryInput {
  /** CNPJ of the platform (punctuation accepted). */
  cnpj: string;
  /** `idCadIntTran`: the seller's name or id on the platform, 2 to 60 characters. */
  id: string;
}

/** `modFrete`: who contracts the transport (MOC 7.0, field X02, NT 2016.002). */
export const NFE_MOD_FRETE = [0, 1, 2, 3, 4, 9] as const;
export type NfeModFrete = (typeof NFE_MOD_FRETE)[number];

export interface NfeInput {
  companyId: string;
  natOp?: string;
  finNfe?: number;
  tpImp?: number;
  /**
   * `indPres`: 1 in person (the default), 2 internet, 3 phone, 4 delivery, 5 in person outside the
   * store, 9 other non-presential. Left out with an `intermediary`, it is 2 (internet).
   */
  indPres?: number;
  /** A sale on a third-party platform (marketplace): `indIntermed` 1 and `infIntermed`. */
  intermediary?: NfeIntermediaryInput | null;
  /**
   * `modFrete` (MOC 7.0, field X02), NF-e only. Left out: 0 (CIF) when the items charge freight,
   * else 9 (no transport).
   */
  modFrete?: NfeModFrete;
  recipient: NfeRecipientInput;
  items: NfeItemInput[];
  payments: NfePaymentInput[];
  change?: number;
  additionalInfo?: string;
  externalId?: string;
  /** Send the NF-e to the recipient's e-mail once it is authorized (default true). */
  sendEmail?: boolean;
}
