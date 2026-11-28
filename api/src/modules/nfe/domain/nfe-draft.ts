import type { NfeSettings } from '@/modules/company/domain/nfe-settings';
import type { ExecutionEnvironment } from '@/shared/domain/execution-environment';
import { Decimal } from '@/shared/types/money';
import { paymentCard } from './card';
import type { NfceCard, NfeAddress, NfeRecipient } from './nfe-document';
import type { NfeItemCalc, NfeItemTax } from './nfe-item';
import type { NfeInput } from './nfe-input';
import { applyTaxDefaults, deriveIdDest } from './tax-defaults';
import {
  computeTotals,
  toCents,
  type NfeItemAmounts,
  type NfeTotals,
} from './totals';

/** The issuer as the XML needs it (company data plus its NF-e settings). */
export interface NfeIssuer {
  cnpj: string;
  legalName: string;
  tradeName: string | null;
  uf: string;
  /** IBGE code of the UF (cUF). */
  cUF: string;
  stateRegistration: string;
  crt: number | null;
  address: NfeAddress;
}

export interface NfeDraftItem {
  nItem: number;
  code: string;
  gtin: string | null;
  description: string;
  ncm: string;
  cest: string | null;
  cfop: string;
  unit: string;
  /** 4 decimals. */
  quantity: string;
  /** 10 decimals. */
  unitPrice: string;
  tax: NfeItemTax;
  amounts: NfeItemAmounts;
  /** Filled by the fiscal engine after the draft is built; null until then. */
  calc: NfeItemCalc | null;
}

export interface NfeDraftPayment {
  tPag: string;
  cents: number;
  /** NFC-e only. */
  card?: NfceCard;
}

/** A normalized request: what the validators check and the builder turns into XML. */
export interface NfeDraft {
  /** 55 = NF-e, 65 = NFC-e. */
  model: 55 | 65;
  environment: ExecutionEnvironment;
  issuer: NfeIssuer;
  natOp: string;
  finNfe: number;
  tpImp: number;
  indPres: number;
  indFinal: number;
  idDest: 1 | 2;
  /** Null on a NFC-e sold to an unidentified consumer; never on an NF-e. */
  recipient: NfeRecipient | null;
  items: NfeDraftItem[];
  totals: NfeTotals;
  payments: NfeDraftPayment[];
  changeCents: number;
  additionalInfo: string | null;
  externalId: string | null;
  /** Whether the customer gets the documents by e-mail (default true). */
  sendEmail?: boolean;
}

const clean = (value: string): string => value.trim();
const orNull = (value: string | null | undefined): string | null => {
  const text = value?.trim();
  return text ? text : null;
};
const digits = (value: string): string => value.replace(/\D/g, '');
/** CPF/CNPJ without punctuation; the alphanumeric CNPJ keeps its letters. */
const taxIdOf = (value: string): string =>
  value.replace(/[.\s/-]/g, '').toUpperCase();

/** What an NF-e and a NFC-e share: the items with their taxes and totals, payments and free text. */
export type NfeDraftBody = Pick<
  NfeDraft,
  | 'natOp'
  | 'items'
  | 'totals'
  | 'payments'
  | 'changeCents'
  | 'additionalInfo'
  | 'externalId'
  | 'sendEmail'
>;

export type NfeDraftSettings = Pick<
  NfeSettings,
  | 'defaultNatOp'
  | 'defaultOrigin'
  | 'defaultCsosn'
  | 'defaultPisCst'
  | 'defaultCofinsCst'
>;

export function buildDraftBody(
  input: Pick<
    NfeInput,
    | 'natOp'
    | 'items'
    | 'payments'
    | 'change'
    | 'additionalInfo'
    | 'externalId'
    | 'sendEmail'
  >,
  settings: NfeDraftSettings,
): NfeDraftBody {
  const taxes = applyTaxDefaults(input.items, settings);
  const totals = computeTotals(input.items);
  return {
    natOp: clean(input.natOp ?? settings.defaultNatOp),
    items: input.items.map((item, index) => ({
      nItem: index + 1,
      code: clean(item.code),
      gtin: orNull(item.gtin),
      description: clean(item.description),
      ncm: clean(item.ncm),
      cest: orNull(item.cest),
      cfop: clean(item.cfop),
      unit: clean(item.unit),
      quantity: new Decimal(item.quantity).toFixed(4),
      unitPrice: new Decimal(item.unitPrice).toFixed(10),
      tax: taxes[index],
      amounts: totals.items[index],
      calc: null,
    })),
    totals,
    payments: input.payments.map((p) => ({
      tPag: clean(p.tPag),
      cents: toCents(p.amount),
      card: paymentCard(p.tPag.trim(), p.card),
    })),
    changeCents: toCents(input.change ?? 0),
    additionalInfo: orNull(input.additionalInfo),
    externalId: orNull(input.externalId),
    ...(input.sendEmail === false ? { sendEmail: false } : {}),
  };
}

export function buildDraft(
  input: NfeInput,
  issuer: NfeIssuer,
  settings: NfeDraftSettings,
  environment: ExecutionEnvironment,
): NfeDraft {
  const address = input.recipient.address;
  const recipientUf = clean(address.state).toUpperCase();
  const indIeDest = input.recipient.indIeDest as 1 | 2 | 9;
  return {
    ...buildDraftBody(input, settings),
    model: 55,
    environment,
    issuer,
    finNfe: input.finNfe ?? 1,
    tpImp: input.tpImp ?? 1,
    indPres: 1,
    // A contributor buys for resale or use (0); anyone else is a final consumer (1).
    indFinal: indIeDest === 1 ? 0 : 1,
    idDest: deriveIdDest(issuer.uf, recipientUf),
    recipient: {
      taxId: taxIdOf(input.recipient.taxId),
      name: clean(input.recipient.name),
      indIeDest,
      stateRegistration: orNull(
        input.recipient.stateRegistration?.replace(/[.\s/-]/g, ''),
      ),
      email: orNull(input.recipient.email),
      address: {
        street: clean(address.street),
        number: clean(address.number),
        complement: orNull(address.complement),
        district: clean(address.district),
        zip: digits(address.zip),
        cityCode: clean(address.cityCode),
        city: clean(address.city),
        state: recipientUf,
      },
    },
  };
}
