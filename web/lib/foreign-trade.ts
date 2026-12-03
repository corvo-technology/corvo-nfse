import type { ForeignTrade } from "./types";

/** Official codes (XSD of the national NFS-e) with the code visible in the label. */
export const SERVICE_MODES = [
  ["1", "1 - Transfronteiriço"],
  ["2", "2 - Consumo no Brasil"],
  ["3", "3 - Movimento Temporário de Pessoas Físicas"],
  ["4", "4 - Consumo no Exterior"],
  ["5", "5 - Consumo concomitante no território nacional e exterior"],
] as const;

export const RELATIONSHIPS = [
  ["0", "0 - Sem vínculo com o Tomador/Prestador"],
  ["1", "1 - Controlada"],
  ["2", "2 - Controladora"],
  ["3", "3 - Coligada"],
  ["4", "4 - Matriz"],
  ["5", "5 - Filial ou sucursal"],
  ["6", "6 - Outro vínculo"],
] as const;

/** Banco Central currency codes; "other" asks for the 3-digit code. */
export const CURRENCIES = [["220", "220 - Dólar dos EUA (USD)"], ["978", "978 - Euro (EUR)"], ["540", "540 - Libra esterlina (GBP)"]] as const;
export const OTHER_CURRENCY = "other";

export const SUPPORT_MECHANISMS_PROVIDER = [
  ["01", "01 - Nenhum"],
  ["02", "02 - ACC - Adiantamento sobre Contrato de Câmbio - Redução a Zero do IR e do IOF"],
  ["03", "03 - ACE - Adiantamento sobre Cambiais Entregues - Redução a Zero do IR e do IOF"],
  ["04", "04 - BNDES-Exim Pós-Embarque - Serviços"],
  ["05", "05 - BNDES-Exim Pré-Embarque - Serviços"],
  ["06", "06 - FGE - Fundo de Garantia à Exportação"],
  ["07", "07 - PROEX - Equalização"],
  ["08", "08 - PROEX - Financiamento"],
] as const;

export const SUPPORT_MECHANISMS_TAKER = [
  ["01", "01 - Nenhum"],
  ["02", "02 - Adm. Pública e Repr. Internacional"],
  ["03", "03 - Aluguéis e Arrend. Mercantil de máquinas, equip., embarc. e aeronaves"],
  ["04", "04 - Arrendamento Mercantil de aeronave para empresa de transporte aéreo público"],
  ["05", "05 - Comissão a agentes externos na exportação"],
  ["06", "06 - Despesas de armazenagem, mov. e transporte de carga no exterior"],
  ["07", "07 - Eventos FIFA (subsidiária)"],
  ["08", "08 - Eventos FIFA"],
  ["09", "09 - Fretes, arrendamentos de embarcações ou aeronaves e outros"],
  ["10", "10 - Material Aeronáutico"],
  ["11", "11 - Promoção de Bens no Exterior"],
  ["12", "12 - Promoção de Dest. Turísticos Brasileiros"],
  ["13", "13 - Promoção do Brasil no Exterior"],
  ["14", "14 - Promoção Serviços no Exterior"],
  ["15", "15 - RECINE"],
  ["16", "16 - RECOPA"],
  ["17", "17 - Registro e Manutenção de marcas, patentes e cultivares"],
  ["18", "18 - REICOMP"],
  ["19", "19 - REIDI"],
  ["20", "20 - REPENEC"],
  ["21", "21 - REPES"],
  ["22", "22 - RETAERO"],
  ["23", "23 - RETID"],
  ["24", "24 - Royalties, Assistência Técnica, Científica e Assemelhados"],
  ["25", "25 - Serviços de avaliação da conformidade vinculados aos Acordos da OMC"],
  ["26", "26 - ZPE"],
] as const;

export const TEMPORARY_GOODS = [
  ["1", "1 - Não"],
  ["2", "2 - Vinculada - Declaração Única de Importação"],
  ["3", "3 - Vinculada - Declaração Única de Exportação"],
] as const;

export const SEND_TO_MDIC = [["0", "0 - Não enviar para o MDIC"], ["1", "1 - Enviar para o MDIC"]] as const;

/** The form fields, all text: selects start empty ("") and nothing is pre-selected. */
export interface ForeignTradeForm {
  serviceMode: string; relationship: string;
  /** A code from CURRENCIES, OTHER_CURRENCY, or "" (nothing chosen). */
  currency: string; currencyOther: string; amountInCurrency: string;
  supportMechanismProvider: string; supportMechanismTaker: string;
  temporaryGoodsMovement: string; importDeclarationNumber: string; exportRegistrationNumber: string;
  invoiceNumber: string; exchangeContractNumber: string; sendToMdic: string; resultCountry: string;
}

export const emptyForeignTrade = (): ForeignTradeForm => ({
  serviceMode: "", relationship: "", currency: "", currencyOther: "", amountInCurrency: "",
  supportMechanismProvider: "", supportMechanismTaker: "", temporaryGoodsMovement: "",
  importDeclarationNumber: "", exportRegistrationNumber: "", invoiceNumber: "", exchangeContractNumber: "",
  sendToMdic: "", resultCountry: "",
});

/** The saved `service.foreignTrade` as form values, so a copy of a note to a customer abroad keeps the comércio exterior data. */
export function foreignTradeToForm(trade: ForeignTrade | undefined): ForeignTradeForm {
  if (!trade) return emptyForeignTrade();
  const known = CURRENCIES.some(([code]) => code === trade.currency);
  return {
    ...emptyForeignTrade(),
    serviceMode: trade.serviceMode, relationship: trade.relationship,
    currency: known ? trade.currency : OTHER_CURRENCY, currencyOther: known ? "" : trade.currency,
    amountInCurrency: String(trade.amountInCurrency),
    supportMechanismProvider: trade.supportMechanismProvider, supportMechanismTaker: trade.supportMechanismTaker,
    temporaryGoodsMovement: trade.temporaryGoodsMovement,
    importDeclarationNumber: trade.importDeclarationNumber ?? "", exportRegistrationNumber: trade.exportRegistrationNumber ?? "",
    invoiceNumber: trade.invoiceNumber ?? "", exchangeContractNumber: trade.exchangeContractNumber ?? "",
    sendToMdic: trade.sendToMdic ?? "", resultCountry: trade.resultCountry ?? "",
  };
}

export const currencyCode = (f: Pick<ForeignTradeForm, "currency" | "currencyOther">) => (f.currency === OTHER_CURRENCY ? f.currencyOther.trim() : f.currency);

/** Accepts "1500", "1500.5", "1.500,50". */
export function parseForeignAmount(value: string): number {
  const text = value.trim();
  if (!text) return NaN;
  return Number(text.includes(",") ? text.replace(/\./g, "").replace(",", ".") : text);
}

export type ForeignTradeErrorKey = keyof ForeignTradeForm;
export type ForeignTradeErrorCode = "required" | "currencyCode" | "amount" | "diRequired" | "reRequired" | "digits" | "country";

/** Minimal client checks; the API repeats them. The value is an error code the component shows in the user's language. */
export function foreignTradeErrors(f: ForeignTradeForm): Partial<Record<ForeignTradeErrorKey, ForeignTradeErrorCode>> {
  const errors: Partial<Record<ForeignTradeErrorKey, ForeignTradeErrorCode>> = {};
  for (const key of ["serviceMode", "relationship", "supportMechanismProvider", "supportMechanismTaker", "temporaryGoodsMovement"] as const) if (!f[key]) errors[key] = "required";
  if (!f.currency) errors.currency = "required";
  else if (f.currency === OTHER_CURRENCY && !/^\d{3}$/.test(f.currencyOther.trim())) errors.currencyOther = "currencyCode";
  const amount = parseForeignAmount(f.amountInCurrency);
  if (!f.amountInCurrency.trim()) errors.amountInCurrency = "required";
  else if (!(amount > 0) || Math.round(amount * 100) / 100 !== amount) errors.amountInCurrency = "amount";
  if (f.temporaryGoodsMovement === "2" && !f.importDeclarationNumber.trim()) errors.importDeclarationNumber = "diRequired";
  if (f.temporaryGoodsMovement === "3" && !f.exportRegistrationNumber.trim()) errors.exportRegistrationNumber = "reRequired";
  for (const key of ["invoiceNumber", "exchangeContractNumber"] as const) if (f[key].trim() && !/^\d{1,20}$/.test(f[key].trim())) errors[key] = "digits";
  if (f.resultCountry.trim() && !/^[A-Za-z]{2}$/.test(f.resultCountry.trim())) errors.resultCountry = "country";
  return errors;
}

/** The `service.foreignTrade` body: only what is filled; DI/RE only for the movement that asks for it. */
export function buildForeignTrade(f: ForeignTradeForm): ForeignTrade {
  const di = f.temporaryGoodsMovement === "2" ? f.importDeclarationNumber.trim() : "";
  const re = f.temporaryGoodsMovement === "3" ? f.exportRegistrationNumber.trim() : "";
  const country = f.resultCountry.trim().toUpperCase();
  return {
    serviceMode: f.serviceMode,
    relationship: f.relationship,
    currency: currencyCode(f),
    amountInCurrency: parseForeignAmount(f.amountInCurrency),
    supportMechanismProvider: f.supportMechanismProvider,
    supportMechanismTaker: f.supportMechanismTaker,
    temporaryGoodsMovement: f.temporaryGoodsMovement,
    ...(di ? { importDeclarationNumber: di } : {}),
    ...(re ? { exportRegistrationNumber: re } : {}),
    ...(f.invoiceNumber.trim() ? { invoiceNumber: f.invoiceNumber.trim() } : {}),
    ...(f.exchangeContractNumber.trim() ? { exchangeContractNumber: f.exchangeContractNumber.trim() } : {}),
    ...(f.sendToMdic ? { sendToMdic: f.sendToMdic } : {}),
    ...(country ? { resultCountry: country } : {}),
  };
}
