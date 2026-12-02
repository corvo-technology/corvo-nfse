import type { FiscalIssue } from '@/shared/fiscal/fiscal-validation-error';

/**
 * Foreign trade data of the service (DPS `serv/comExt`). Every code is the one of the official
 * schema (XSD RTC v1.01 / NT 009), sent as text. Sefin rule E0330 requires the group whenever the
 * tomador lives abroad.
 */
export interface ForeignTrade {
  /** `mdPrestacao`. */
  serviceMode: string;
  /** `vincPrest`. */
  relationship: string;
  /** `tpMoeda`: BCB currency code with 3 digits (220 = USD, 978 = EUR, 540 = GBP). */
  currency: string;
  /** Value of the service in `currency`: `vServMoeda` (v1.01) or `vFatura` (NT 009). */
  amountInCurrency: number;
  /** `mecAFComexP`. */
  supportMechanismProvider: string;
  /** `mecAFComexT`. */
  supportMechanismTaker: string;
  /** `movTempBens`. */
  temporaryGoodsMovement: string;
  /** `nDI` (v1.01) or `nDUIMP` (NT 009). */
  importDeclarationNumber?: string;
  /** `nRE` (v1.01) or `nDUE` (NT 009). */
  exportRegistrationNumber?: string;
  /** `nFatura` (NT 009 only). */
  invoiceNumber?: string;
  /** `nContCambio` (NT 009 only). */
  exchangeContractNumber?: string;
  /** `mdic`: 0 = do not send, 1 = send the invoice to the MDIC. Sent as 0 when omitted. */
  sendToMdic?: string;
  /** `tribMun/cPaisResult`: ISO 3166-1 alpha-2 country where the result of the service happened. */
  resultCountry?: string;
}

/** Official codes with their pt-BR meaning (used in messages and in the API docs). */
export const SERVICE_MODES = {
  '1': 'Transfronteiriço',
  '2': 'Consumo no Brasil',
  '3': 'Movimento Temporário de Pessoas Físicas',
  '4': 'Consumo no Exterior',
  '5': 'Consumo concomitante no território nacional e exterior',
} as const;

export const RELATIONSHIPS = {
  '0': 'Sem vínculo com o Tomador/Prestador',
  '1': 'Controlada',
  '2': 'Controladora',
  '3': 'Coligada',
  '4': 'Matriz',
  '5': 'Filial ou sucursal',
  '6': 'Outro vínculo',
} as const;

export const SUPPORT_MECHANISMS_PROVIDER = {
  '01': 'Nenhum',
  '02': 'ACC - Adiantamento sobre Contrato de Câmbio - Redução a Zero do IR e do IOF',
  '03': 'ACE - Adiantamento sobre Cambiais Entregues - Redução a Zero do IR e do IOF',
  '04': 'BNDES-Exim Pós-Embarque - Serviços',
  '05': 'BNDES-Exim Pré-Embarque - Serviços',
  '06': 'FGE - Fundo de Garantia à Exportação',
  '07': 'PROEX - Equalização',
  '08': 'PROEX - Financiamento',
} as const;

export const SUPPORT_MECHANISMS_TAKER = {
  '01': 'Nenhum',
  '02': 'Adm. Pública e Repr. Internacional',
  '03': 'Aluguéis e Arrend. Mercantil de máquinas, equip., embarc. e aeronaves',
  '04': 'Arrendamento Mercantil de aeronave para empresa de transporte aéreo público',
  '05': 'Comissão a agentes externos na exportação',
  '06': 'Despesas de armazenagem, mov. e transporte de carga no exterior',
  '07': 'Eventos FIFA (subsidiária)',
  '08': 'Eventos FIFA',
  '09': 'Fretes, arrendamentos de embarcações ou aeronaves e outros',
  '10': 'Material Aeronáutico',
  '11': 'Promoção de Bens no Exterior',
  '12': 'Promoção de Dest. Turísticos Brasileiros',
  '13': 'Promoção do Brasil no Exterior',
  '14': 'Promoção Serviços no Exterior',
  '15': 'RECINE',
  '16': 'RECOPA',
  '17': 'Registro e Manutenção de marcas, patentes e cultivares',
  '18': 'REICOMP',
  '19': 'REIDI',
  '20': 'REPENEC',
  '21': 'REPES',
  '22': 'RETAERO',
  '23': 'RETID',
  '24': 'Royalties, Assistência Técnica, Científica e Assemelhados',
  '25': 'Serviços de avaliação da conformidade vinculados aos Acordos da OMC',
  '26': 'ZPE',
} as const;

export const TEMPORARY_GOODS_MOVEMENTS = {
  '1': 'Não',
  '2': 'Vinculada - Declaração Única de Importação',
  '3': 'Vinculada - Declaração Única de Exportação',
} as const;

export const MDIC_OPTIONS = {
  '0': 'Não enviar para o MDIC',
  '1': 'Enviar para o MDIC',
} as const;

/** The DPS accepts the longest of the two layouts (nDUIMP has 15 characters); the XSD checks the exact one. */
const DOCUMENT_NUMBER_MAX = 15;
const INVOICE_NUMBER = /^\d{1,20}$/;
const CURRENCY = /^\d{3}$/;

const FIELD_LABEL: Record<string, string> = {
  serviceMode: 'modo de prestação',
  relationship: 'vínculo entre as partes',
  currency: 'moeda',
  amountInCurrency: 'valor do serviço na moeda',
  supportMechanismProvider: 'mecanismo de apoio do prestador',
  supportMechanismTaker: 'mecanismo de apoio do tomador',
  temporaryGoodsMovement: 'movimentação temporária de bens',
};

const prefix = 'service.foreignTrade';

function optionsText(options: Record<string, string>): string {
  return Object.entries(options)
    .map(([code, label]) => `${code} = ${label}`)
    .join('; ');
}

function code(
  raw: Record<string, unknown>,
  key: keyof typeof FIELD_LABEL,
  options: Record<string, string>,
  issues: FiscalIssue[],
): string | undefined {
  const field = `${prefix}.${key}`;
  const label = FIELD_LABEL[key];
  const value = raw[key];
  if (value === undefined || value === null || value === '') {
    issues.push({
      field,
      code: 'required',
      message: `Informe ${label} (${field}). Opções: ${optionsText(options)}.`,
    });
    return undefined;
  }
  if (typeof value !== 'string' || !(value in options)) {
    issues.push({
      field,
      code: 'invalid_option',
      message: `${field} inválido (${label}). Opções: ${optionsText(options)}.`,
    });
    return undefined;
  }
  return value;
}

function optionalText(
  raw: Record<string, unknown>,
  key: string,
  issues: FiscalIssue[],
  check: (value: string) => string | null,
): string | undefined {
  const value = raw[key];
  if (value === undefined || value === null || value === '') return undefined;
  const field = `${prefix}.${key}`;
  if (typeof value !== 'string') {
    issues.push({
      field,
      code: 'invalid_type',
      message: `${field} deve ser um texto`,
    });
    return undefined;
  }
  const text = value.trim();
  if (text === '') return undefined;
  const problem = check(text);
  if (problem !== null) {
    issues.push({ field, code: 'invalid', message: `${field} ${problem}` });
    return undefined;
  }
  return text;
}

const countries = new Intl.DisplayNames(['en'], {
  type: 'region',
  fallback: 'none',
});

function knownCountry(value: string): boolean {
  if (!/^[A-Z]{2}$/.test(value)) return false;
  try {
    return countries.of(value) !== undefined;
  } catch {
    return false;
  }
}

/**
 * Validates `service.foreignTrade` against the official codes and the Sefin rules that can be
 * checked without the layout: E0333, E0341, E0343, E0345 (code 0 is refused) and E0352, E0354,
 * E0356 (DI/DUIMP and RE/DU-E according to the temporary goods movement).
 */
export function normalizeForeignTrade(
  raw: unknown,
  issues: FiscalIssue[],
): ForeignTrade | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    issues.push({
      field: prefix,
      code: 'invalid_type',
      message: `${prefix} deve ser um objeto`,
    });
    return undefined;
  }
  const before = issues.length;
  const data = raw as Record<string, unknown>;

  const serviceMode = code(data, 'serviceMode', SERVICE_MODES, issues);
  const relationship = code(data, 'relationship', RELATIONSHIPS, issues);

  let currency: string | undefined;
  const rawCurrency = data.currency;
  if (rawCurrency === undefined || rawCurrency === null || rawCurrency === '') {
    issues.push({
      field: `${prefix}.currency`,
      code: 'required',
      message: `Informe a moeda (${prefix}.currency) com o código de 3 dígitos do Banco Central (220 = USD, 978 = EUR, 540 = GBP).`,
    });
  } else if (typeof rawCurrency !== 'string' || !CURRENCY.test(rawCurrency)) {
    issues.push({
      field: `${prefix}.currency`,
      code: 'invalid',
      message: `${prefix}.currency deve ter 3 dígitos, no código do Banco Central (220 = USD, 978 = EUR, 540 = GBP).`,
    });
  } else {
    currency = rawCurrency;
  }

  let amountInCurrency: number | undefined;
  const rawAmount = data.amountInCurrency;
  if (rawAmount === undefined || rawAmount === null || rawAmount === '') {
    issues.push({
      field: `${prefix}.amountInCurrency`,
      code: 'required',
      message: `Informe o valor do serviço na moeda estrangeira (${prefix}.amountInCurrency).`,
    });
  } else if (
    typeof rawAmount !== 'number' ||
    !Number.isFinite(rawAmount) ||
    rawAmount <= 0 ||
    Math.round(rawAmount * 100) / 100 !== rawAmount ||
    rawAmount > 9999999999999.99
  ) {
    issues.push({
      field: `${prefix}.amountInCurrency`,
      code: 'invalid',
      message: `${prefix}.amountInCurrency deve ser um número maior que zero, com no máximo 2 casas decimais.`,
    });
  } else {
    amountInCurrency = rawAmount;
  }

  const supportMechanismProvider = code(
    data,
    'supportMechanismProvider',
    SUPPORT_MECHANISMS_PROVIDER,
    issues,
  );
  const supportMechanismTaker = code(
    data,
    'supportMechanismTaker',
    SUPPORT_MECHANISMS_TAKER,
    issues,
  );
  const temporaryGoodsMovement = code(
    data,
    'temporaryGoodsMovement',
    TEMPORARY_GOODS_MOVEMENTS,
    issues,
  );

  const documentNumber = (value: string) =>
    value.length > DOCUMENT_NUMBER_MAX
      ? `deve ter no máximo ${DOCUMENT_NUMBER_MAX} caracteres`
      : null;
  const importDeclarationNumber = optionalText(
    data,
    'importDeclarationNumber',
    issues,
    documentNumber,
  );
  const exportRegistrationNumber = optionalText(
    data,
    'exportRegistrationNumber',
    issues,
    documentNumber,
  );
  const invoiceNumber = optionalText(data, 'invoiceNumber', issues, (v) =>
    INVOICE_NUMBER.test(v) ? null : 'deve ter de 1 a 20 dígitos',
  );
  const exchangeContractNumber = optionalText(
    data,
    'exchangeContractNumber',
    issues,
    (v) => (INVOICE_NUMBER.test(v) ? null : 'deve ter de 1 a 20 dígitos'),
  );

  // E0352, E0354 and E0356: the documents follow the temporary goods movement.
  if (temporaryGoodsMovement === '2' && importDeclarationNumber === undefined) {
    issues.push({
      field: `${prefix}.importDeclarationNumber`,
      code: 'required',
      message: `Informe o número da declaração de importação (${prefix}.importDeclarationNumber): obrigatório quando a movimentação temporária de bens é 2 (vinculada a Declaração Única de Importação).`,
    });
  }
  if (
    temporaryGoodsMovement === '3' &&
    exportRegistrationNumber === undefined
  ) {
    issues.push({
      field: `${prefix}.exportRegistrationNumber`,
      code: 'required',
      message: `Informe o número do registro de exportação (${prefix}.exportRegistrationNumber): obrigatório quando a movimentação temporária de bens é 3 (vinculada a Declaração Única de Exportação).`,
    });
  }
  if (
    temporaryGoodsMovement === '1' &&
    (importDeclarationNumber !== undefined ||
      exportRegistrationNumber !== undefined)
  ) {
    issues.push({
      field: `${prefix}.temporaryGoodsMovement`,
      code: 'not_allowed',
      message: `Os números de declaração de importação e de registro de exportação não podem ser enviados quando a movimentação temporária de bens é 1 (Não).`,
    });
  }

  let sendToMdic: string | undefined;
  const rawMdic = data.sendToMdic;
  if (rawMdic !== undefined && rawMdic !== null && rawMdic !== '') {
    if (typeof rawMdic !== 'string' || !(rawMdic in MDIC_OPTIONS)) {
      issues.push({
        field: `${prefix}.sendToMdic`,
        code: 'invalid_option',
        message: `${prefix}.sendToMdic inválido. Opções: ${optionsText(MDIC_OPTIONS)}.`,
      });
    } else {
      sendToMdic = rawMdic;
    }
  }

  let resultCountry: string | undefined;
  const rawCountry = data.resultCountry;
  if (rawCountry !== undefined && rawCountry !== null && rawCountry !== '') {
    const upper =
      typeof rawCountry === 'string' ? rawCountry.trim().toUpperCase() : '';
    if (!knownCountry(upper)) {
      issues.push({
        field: `${prefix}.resultCountry`,
        code: 'invalid_option',
        message: `${prefix}.resultCountry deve ser um código de país ISO 3166-1 alfa-2 (por exemplo US).`,
      });
    } else {
      resultCountry = upper;
    }
  }

  if (issues.length > before) return undefined;
  return {
    serviceMode: serviceMode!,
    relationship: relationship!,
    currency: currency!,
    amountInCurrency: amountInCurrency!,
    supportMechanismProvider: supportMechanismProvider!,
    supportMechanismTaker: supportMechanismTaker!,
    temporaryGoodsMovement: temporaryGoodsMovement!,
    ...(importDeclarationNumber !== undefined
      ? { importDeclarationNumber }
      : {}),
    ...(exportRegistrationNumber !== undefined
      ? { exportRegistrationNumber }
      : {}),
    ...(invoiceNumber !== undefined ? { invoiceNumber } : {}),
    ...(exchangeContractNumber !== undefined ? { exchangeContractNumber } : {}),
    ...(sendToMdic !== undefined ? { sendToMdic } : {}),
    ...(resultCountry !== undefined ? { resultCountry } : {}),
  };
}

/** What the tomador abroad needs: the whole group is mandatory (E0330). */
export function missingForeignTradeIssue(): FiscalIssue {
  const fields = Object.keys(FIELD_LABEL).map((key) => `${prefix}.${key}`);
  return {
    field: prefix,
    code: 'required',
    message: `Tomador no exterior exige as informações de comércio exterior (regra E0330 da Sefin). Informe ${prefix} com: ${fields.join(', ')}.`,
  };
}
