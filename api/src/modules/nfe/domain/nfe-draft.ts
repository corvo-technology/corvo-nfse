import type { NfeSettings } from '@/modules/company/domain/nfe-settings';
import type { ExecutionEnvironment } from '@/shared/domain/execution-environment';
import { Decimal } from '@/shared/types/money';
import { paymentCard } from './card';
import type {
  NfceCard,
  NfeAddress,
  NfeIntermediary,
  NfeRecipient,
} from './nfe-document';
import type { NfeItemCalc, NfeItemTax } from './nfe-item';
import type { NfeInput, NfeModFrete } from './nfe-input';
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
  /** `xPag`, only with `tPag` 99. */
  description?: string;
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
  /** `indIntermed` and `infIntermed`; null on a presential sale (see `intermediaryOf`). */
  intermediary: NfeIntermediary | null;
  indFinal: number;
  idDest: 1 | 2;
  /** `modFrete`, decided once when the draft of the request is built; always 9 on a NFC-e. */
  modFrete: NfeModFrete;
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
      ...(p.description?.trim() ? { description: p.description.trim() } : {}),
    })),
    changeCents: toCents(input.change ?? 0),
    additionalInfo: orNull(input.additionalInfo),
    externalId: orNull(input.externalId),
    ...(input.sendEmail === false ? { sendEmail: false } : {}),
  };
}

/** `indPres` with which the layout asks for `indIntermed` (NT 2020.006). */
export const NON_PRESENTIAL_IND_PRES = [2, 3, 4, 9] as const;

/**
 * `indPres` with which an intermediary (`indIntermed` 1) may go: NT 2020.006 rule B25c-20 refuses it
 * with any other (rejection 435), that is, with 5 (in person outside the store) and 0.
 */
export const INTERMEDIARY_IND_PRES = [1, 2, 3, 4, 9] as const;

/**
 * `indIntermed`/`infIntermed` of the sale. A non-presential sale always says whether there is an
 * intermediary (0 or 1). A presential one (`indPres` 1) carries `indIntermed` only with an intermediary:
 * rule B25c-10 asks for it on every outgoing normal NF-e with `indPres` 1 too, but the SEFAZ-SP
 * authorizes a presential NF-e without it, and leaving it out keeps the XML of today's notes. An
 * intermediary sent with `indPres` 5 is kept so the validator refuses it instead of dropping it silently.
 */
export function intermediaryOf(
  indPres: number,
  input: NfeInput['intermediary'],
): NfeIntermediary | null {
  if (input)
    return {
      indIntermed: 1,
      cnpj: input.cnpj.replace(/[.\s/-]/g, '').toUpperCase(),
      idCadIntTran: input.id.trim(),
    };
  return (NON_PRESENTIAL_IND_PRES as readonly number[]).includes(indPres)
    ? { indIntermed: 0, cnpj: null, idCadIntTran: null }
    : null;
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
  const indPres = input.indPres ?? (input.intermediary ? 2 : 1);
  const body = buildDraftBody(input, settings);
  return {
    ...body,
    // The only place the default is decided: the XML, the DANFE and later attempts use what is stored.
    modFrete: input.modFrete ?? (body.totals.vFrete > 0 ? 0 : 9),
    model: 55,
    environment,
    issuer,
    finNfe: input.finNfe ?? 1,
    tpImp: input.tpImp ?? 1,
    indPres,
    intermediary: intermediaryOf(indPres, input.intermediary),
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
