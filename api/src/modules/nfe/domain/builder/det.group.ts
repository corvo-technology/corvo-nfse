import { centsToString } from '../totals';
import type { NfeDraftItem } from '../nfe-draft';
import {
  NFCE_HOMOLOGATION_ITEM_DESCRIPTION,
  type BuildContext,
  type XmlNode,
} from './context';

const NO_GTIN = 'SEM GTIN';

/** Price with 2 to 10 decimals (the layout's TDec_1110v): trailing zeros beyond 2 are dropped. */
export function unitPriceText(tenDecimals: string): string {
  const [whole, fraction = ''] = tenDecimals.split('.');
  return `${whole}.${fraction.replace(/0+$/, '').padEnd(2, '0')}`;
}

const positive = (cents: number): string | undefined =>
  cents > 0 ? centsToString(cents) : undefined;

function prod(item: NfeDraftItem, description: string): XmlNode {
  const price = unitPriceText(item.unitPrice);
  const gtin = item.gtin ?? NO_GTIN;
  return {
    cProd: item.code,
    cEAN: gtin,
    xProd: description,
    NCM: item.ncm,
    CEST: item.cest ?? undefined,
    // The layout asks for the relevant-scale indicator whenever a CEST is sent.
    indEscala: item.cest ? 'S' : undefined,
    CFOP: item.cfop,
    uCom: item.unit,
    qCom: item.quantity,
    vUnCom: price,
    vProd: centsToString(item.amounts.vProd),
    cEANTrib: gtin,
    uTrib: item.unit,
    qTrib: item.quantity,
    vUnTrib: price,
    vFrete: positive(item.amounts.vFrete),
    vSeg: positive(item.amounts.vSeg),
    vDesc: positive(item.amounts.vDesc),
    vOutro: positive(item.amounts.vOutro),
    indTot: 1,
  };
}

/**
 * The ICMS of the Simples Nacional by CSOSN: 101 with the credit the engine calculated, 500 with the
 * informational data the customer sent, 102 and 400 plain (ICMSSN102).
 */
function icms(item: NfeDraftItem): XmlNode {
  const { origin, csosn } = item.tax;
  const { calc } = item;
  if (csosn === '101' && calc?.pCredSN != null && calc.vCredICMSSN != null)
    return {
      ICMSSN101: {
        orig: origin,
        CSOSN: csosn,
        pCredSN: calc.pCredSN,
        vCredICMSSN: calc.vCredICMSSN,
      },
    };
  if (csosn === '500')
    return {
      ICMSSN500: {
        orig: origin,
        CSOSN: csosn,
        vBCSTRet: calc?.icms500?.vBCSTRet,
        pST: calc?.icms500?.pST,
        vICMSSubstituto: calc?.icms500?.vICMSSubstituto,
        vICMSSTRet: calc?.icms500?.vICMSSTRet,
      },
    };
  return { ICMSSN102: { orig: origin, CSOSN: csosn } };
}

/** Simples Nacional ICMS, zeroed PIS/COFINS "outras operações" and the approximate taxes of the item. */
function imposto(item: NfeDraftItem): XmlNode {
  return {
    vTotTrib: item.calc?.vTotTrib ?? undefined,
    ICMS: icms(item),
    PIS: {
      PISOutr: {
        CST: item.tax.pisCst,
        vBC: '0.00',
        pPIS: '0.0000',
        vPIS: '0.00',
      },
    },
    COFINS: {
      COFINSOutr: {
        CST: item.tax.cofinsCst,
        vBC: '0.00',
        pCOFINS: '0.0000',
        vCOFINS: '0.00',
      },
    },
  };
}

/**
 * `det[]`: one per item, numbered from 1. A NFC-e in homologation puts the fixed text in the first
 * item's `xProd`.
 */
export function detGroup(ctx: BuildContext): XmlNode[] {
  const fixedText = ctx.draft.model === 65 && ctx.tpAmb === 2;
  return ctx.draft.items.map((item) => ({
    '@_nItem': String(item.nItem),
    prod: prod(
      item,
      fixedText && item.nItem === 1
        ? NFCE_HOMOLOGATION_ITEM_DESCRIPTION
        : item.description,
    ),
    imposto: imposto(item),
  }));
}
