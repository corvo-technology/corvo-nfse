/**
 * Response schemas of the public API that have no DTO class (the controllers
 * return domain objects or plain objects). They are written by hand from what
 * each route really returns, so SDK generators get typed responses.
 *
 * Naming: a field is `camelCase` except in billing, schedules and imports,
 * which answer in `snake_case` (kept as is: renaming would break clients).
 */
type Schema = Record<string, unknown>;

const str = (extra: Schema = {}): Schema => ({ type: 'string', ...extra });
const int = (extra: Schema = {}): Schema => ({ type: 'integer', ...extra });
const num = (extra: Schema = {}): Schema => ({ type: 'number', ...extra });
const bool = (extra: Schema = {}): Schema => ({ type: 'boolean', ...extra });
const uuid = (extra: Schema = {}): Schema => str({ format: 'uuid', ...extra });
const dateTime = (extra: Schema = {}): Schema =>
  str({ format: 'date-time', ...extra });
const date = (extra: Schema = {}): Schema =>
  str({ format: 'date', example: '2026-11-24', ...extra });
const nullable = (schema: Schema): Schema => ({ ...schema, nullable: true });
const ref = (name: string): Schema => ({
  $ref: `#/components/schemas/${name}`,
});
const array = (items: Schema, extra: Schema = {}): Schema => ({
  type: 'array',
  items,
  ...extra,
});
/** An object whose listed properties are all present, unless named in `optional`. */
function obj(
  properties: Record<string, Schema>,
  optional: string[] = [],
  extra: Schema = {},
): Schema {
  return {
    type: 'object',
    properties,
    required: Object.keys(properties).filter((key) => !optional.includes(key)),
    ...extra,
  };
}

const TAX_REGIME_KINDS = [
  'MEI',
  'SIMPLES_NACIONAL',
  'LUCRO_PRESUMIDO',
  'LUCRO_REAL',
  'OUTRO_REGIME',
  'UNKNOWN',
];
const REVIEW_STATUS = ['unreviewed', 'approved', 'rejected'];
const NFE_STATUS_VALUES = [
  'queued',
  'contingency_pending',
  'processing',
  'authorized',
  'rejected',
  'denied',
  'retry_pending',
  'reconciliation_required',
  'manual_review',
  'cancelling',
  'cancelled',
  'discarded',
];

/** Every error code the API can return in `code`, grouped by where it comes from. */
export const API_ERROR_CODES = [
  'ERROR_BAD_REQUEST',
  'ERROR_UNAUTHORIZED',
  'ERROR_PAYMENT_REQUIRED',
  'ERROR_FORBIDDEN',
  'ERROR_NOT_FOUND',
  'ERROR_METHOD_NOT_ALLOWED',
  'ERROR_CONFLICT',
  'ERROR_GONE',
  'ERROR_PAYLOAD_TOO_LARGE',
  'ERROR_UNSUPPORTED_MEDIA_TYPE',
  'ERROR_UNPROCESSABLE_ENTITY',
  'ERROR_RATE_LIMIT_EXCEEDED',
  'ERROR_INTERNAL',
  'ERROR_BAD_GATEWAY',
  'ERROR_SERVICE_UNAVAILABLE',
  'ERROR_GATEWAY_TIMEOUT',
  'ERROR_VALIDATION',
  'ERROR_INVALID_JSON',
  'ERROR_INVALID_CURSOR',
  'ERROR_INVALID_LIMIT',
  'ERROR_UNKNOWN_FIELD',
  'ERROR_PERMISSION_DENIED',
  'ERROR_COMPANY_NOT_FOUND',
  'ERROR_COMPANY_NOT_READY',
  'ERROR_COMPANY_BLOCKED',
  'ERROR_COMPANY_ALREADY_EXISTS',
  'ERROR_INVOICE_NOT_FOUND',
  'ERROR_EXTERNAL_ID_AMBIGUOUS',
  'ERROR_INVALID_INVOICE_TRANSITION',
  'ERROR_CONCURRENT_INVOICE_TRANSITION',
  'ERROR_INVOICE_NOT_CANCELLABLE',
  'ERROR_INVOICE_NOT_SUBSTITUTABLE',
  'ERROR_INVALID_CANCELLATION_REASON',
  'ERROR_IDEMPOTENCY_CONFLICT',
  'ERROR_DUPLICATE_IDEMPOTENCY_KEY_IN_BATCH',
  'ERROR_CERTIFICATE_NOT_FOUND',
  'ERROR_CERTIFICATE_INVALID',
  'ERROR_CERTIFICATE_EXPIRED',
  'ERROR_CERTIFICATE_TAX_ID_MISMATCH',
  'ERROR_INSUFFICIENT_CREDITS',
  'ERROR_QUOTA_EXCEEDED',
  'ERROR_WORKSPACE_LIMIT_REACHED',
  'ERROR_MONTHLY_LIMIT_EXCEEDED',
  'ERROR_DAILY_LIMIT_EXCEEDED',
  'ERROR_PLAN_BLOCKED',
  'ERROR_SCHEDULE_NOT_FOUND',
  'ERROR_SCHEDULE_STATE',
  'ERROR_SCHEDULE_LIMIT',
  'ERROR_IMPORT_NOT_FOUND',
  'ERROR_IMPORT_STATE',
  'ERROR_IMPORT_EMPTY',
  'ERROR_IMPORT_FILE_INVALID',
  'ERROR_IMPORT_FILE_TOO_LARGE',
  'ERROR_IMPORT_TOO_MANY_ROWS',
  'ERROR_IMPORT_UNREADABLE',
  'ERROR_IMPORT_COMPANY_REQUIRED',
  'ERROR_IMPORT_COMPANY_NOT_FOUND',
  'ERROR_IMPORT_COMPANY_MISMATCH',
  'ERROR_IMPORT_EMIT_FAILED',
  'ERROR_TAX_CALCULATION_UNAVAILABLE',
  'ERROR_TAX_REGIME_NOT_SUPPORTED',
  'ERROR_SERVER_BUSY',
  'ERROR_PROXY_MODE_UNAVAILABLE',
  'ERROR_PROXY_MODE_DISABLED',
  'ERROR_PROXY_MODE_IN_USE',
  'ERROR_CERTIFICATE_IN_USE',
  'ERROR_CERTIFICATE_NOT_IN_TENANT',
  'ERROR_CERTIFICATE_NOT_ACTIVE',
  'ERROR_CERTIFICATE_ALREADY_EXISTS',
  'ERROR_PROXY_CERTIFICATE_NOT_ALLOWED',
  'ERROR_CERTIFICATE_DETACH_NOT_ALLOWED',
  'ERROR_DPS_SERIES_LOCKED',
  'ERROR_DPS_SERIES_INVALID',
  'ERROR_BATCH_TOO_LARGE',
  'ERROR_WORKSPACE_NOT_FOUND',
  'ERROR_WORKSPACE_KEY_NOT_ALLOWED',
  'ERROR_WORKSPACE_HEADER_NOT_ALLOWED',
  'ERROR_WORKSPACE_PLAN_REQUIRED',
  'ERROR_WORKSPACE_PLAN_SHARED',
  'ERROR_WORKSPACE_EXTERNAL_ID_TAKEN',
  'ERROR_WORKSPACE_PENDING_DELETION',
  'ERROR_WORKSPACE_SHARING_UNAVAILABLE',
  'ERROR_ACCOUNT_DELETION_PENDING',
] as const;

export const COMPONENT_SCHEMAS: Record<string, Schema> = {
  ApiErrorCode: str({
    enum: [...API_ERROR_CODES],
    description:
      'Error codes that start with `ERROR_`. The list can grow: treat an unknown code as its HTTP status. Some routes also answer with a feature code without the prefix (for example `CNPJ_INVALID`, `CHECKOUT_INVALID`, `PACKAGE_TOO_LARGE`, `DPS_NUMBER_BELOW_CURRENT`, `NO_PLAN_ASSIGNED`); those are described on the operation.',
  }),
  DataNull: obj({ data: nullable({ type: 'object' }) }),
  Deleted: obj({ deleted: bool({ enum: [true] }) }),
  PostalAddress: obj(
    {
      street: str(),
      number: str(),
      complement: str(),
      district: str(),
      city: str(),
      state: str({ minLength: 2, maxLength: 2, example: 'SP' }),
      zip: str({ example: '01310100' }),
    },
    ['complement'],
  ),

  // --- Companies -----------------------------------------------------------
  Company: obj(
    {
      id: uuid(),
      tenantId: uuid(),
      legalName: str(),
      tradeName: nullable(str()),
      taxId: str({ description: 'CNPJ, digits only.' }),
      municipalReg: nullable(str()),
      sendMunicipalReg: bool(),
      municipalityCode: str({ description: '7-digit IBGE code.' }),
      defaultServiceCode: nullable(str()),
      addressStreet: nullable(str()),
      addressNumber: nullable(str()),
      addressComplement: nullable(str()),
      addressDistrict: nullable(str()),
      addressCity: nullable(str()),
      addressState: nullable(str()),
      addressZip: nullable(str()),
      simplesRate: nullable(str({ description: 'Percent, e.g. "6.00".' })),
      simplesIssRate: nullable(str({ description: 'Percent, e.g. "2.00".' })),
      openingDate: nullable(
        date({
          description:
            'Date the CNPJ opened. Sizes the MEI yearly limit of the first year. Filled from the public CNPJ registry when it is not sent.',
        }),
      ),
      fiscalSchemaVersion: str(),
      certificateId: nullable(
        uuid({
          description:
            'The certificate the company issues with: its own or an office certificate. Null when it has none.',
        }),
      ),
      dpsSeries: str({
        example: '1',
        description:
          'The DPS series of the company, a number from 1 to 99999. Change it with `PUT /companies/{id}/dps-sequence`, only before the first DPS number is reserved.',
      }),
      proxyStatus: str({
        enum: ['unknown', 'ok', 'problem'],
        description:
          'Office mode: whether the power of attorney of the office certificate was last seen working (`ok`), refused by the government (`problem`) or not tried yet (`unknown`). Always `unknown` with the own certificate of the company. Filter the list with `?proxyStatus=`.',
      }),
      proxyCheckedAt: nullable(
        dateTime({ description: 'When `proxyStatus` was last confirmed.' }),
      ),
      proxyLastError: nullable(
        str({
          description:
            'A readable explanation of the last refusal, set while `proxyStatus` is `problem`. Any CPF or CNPJ in it is hidden.',
        }),
      ),
      environment: str({ enum: ['test', 'live'] }),
      status: str({ enum: ['pending_setup', 'ready', 'blocked'] }),
      setupGaps: array(str(), {
        description:
          'What is still missing before the company can issue, in test and in live (for example `certificate`: no active A1 certificate).',
      }),
      taxRegime: nullable(
        str({
          enum: ['MEI', 'Simples Nacional', 'Lucro Presumido', 'Lucro Real'],
        }),
      ),
      simpleNational: bool(),
      specialRegime: nullable(str()),
      municipalityAgreement: ref('MunicipalityAgreement'),
      warnings: array(ref('RegistryWarning'), {
        description:
          'Only on creation: differences between what you sent and the public CNPJ registry. They never block the request.',
      }),
      createdAt: dateTime(),
      updatedAt: dateTime(),
    },
    [
      'tradeName',
      'municipalReg',
      'sendMunicipalReg',
      'municipalityCode',
      'defaultServiceCode',
      'addressStreet',
      'addressNumber',
      'addressComplement',
      'addressDistrict',
      'addressCity',
      'addressState',
      'addressZip',
      'simplesRate',
      'simplesIssRate',
      'openingDate',
      'municipalityAgreement',
      'warnings',
      'proxyCheckedAt',
      'proxyLastError',
    ],
  ),
  CompanyBatchResult: obj(
    {
      results: array(
        obj(
          {
            cnpj: str({ description: 'The CNPJ of the row, digits only.' }),
            status: str({
              enum: ['created', 'exists', 'error'],
              description:
                '`created`: the company was registered. `exists`: the workspace already had it, nothing changed. `error`: this row failed, see `code`.',
            }),
            companyId: uuid({
              description:
                'The company of the row, when it was created (also on `CERTIFICATE_LINK_FAILED`).',
            }),
            code: str({
              description:
                'Why the row failed: `CNPJ_INVALID`, `CNPJ_NOT_FOUND`, `CNPJ_LOOKUP_UNAVAILABLE`, `CNPJ_INACTIVE`, `REGIME_REQUIRED`, `SIMPLES_RATE_REQUIRED`, `MUNICIPALITY_UNKNOWN`, `TAX_REGIME_NOT_SUPPORTED`, `INVALID_DATA`, `QUOTA_EXCEEDED` (the plan limit; the rows after it are not tried), `CERTIFICATE_LINK_FAILED` or `COMPANY_CREATE_FAILED`.',
            }),
            message: str(),
          },
          ['companyId', 'code', 'message'],
        ),
        { description: 'One answer per sent row, in the same order.' },
      ),
      created: int(),
      exists: int(),
      errors: int(),
    },
    [],
    {},
  ),
  Settings: obj({
    proxyMode: bool({
      description:
        'Whether the workspace is in the office mode: companies issue with a certificate shared by the office.',
    }),
    defaultDpsSeries: nullable(
      str({
        description:
          'The series new companies start with, set by you. Null: the default of the mode.',
      }),
    ),
    effectiveDefaultDpsSeries: str({
      example: '2',
      description:
        'The series a new company really gets: `defaultDpsSeries`, else the default of the mode (2 in the office mode, 1 otherwise).',
    }),
    proxyModeAvailable: bool({
      description:
        'Whether this installation lets the office mode be turned on (`NFSE_PROXY_MODE_ENABLED`).',
    }),
  }),
  RegistryWarning: obj({
    code: str({
      enum: ['TAX_REGIME_REGISTRY_MISMATCH', 'MEI_MUNICIPALITY_MISMATCH'],
    }),
    message: str(),
  }),
  MunicipalityAgreement: obj({
    status: str({
      enum: ['not_checked', 'active', 'inactive', 'unknown', 'not_found'],
      description:
        'Whether the municipality joined the national NFS-e system, as the Receita answered.',
    }),
    checkedAt: nullable(dateTime()),
    agreementType: nullable(str()),
  }),
  CnpjProfile: obj(
    {
      legalName: str(),
      tradeName: str(),
      address: ref('PostalAddress'),
      municipalityCode: nullable(
        str({ description: '7-digit IBGE code of the registered address.' }),
      ),
      openingDate: nullable(
        date({ description: 'Date the CNPJ opened, when the registry says.' }),
      ),
      simples: nullable(bool()),
      mei: nullable(bool()),
      active: bool({
        description: 'False when the registry says the CNPJ is not active.',
      }),
      situation: str({ example: 'ATIVA' }),
      cnae: nullable(
        obj({ code: str({ example: '9602501' }), description: str() }, [], {
          description: 'Main activity (CNAE, 7 digits).',
        }),
      ),
      secondaryCnaes: array(
        obj({ code: str({ example: '9602502' }), description: str() }),
      ),
      suggestedServiceCode: nullable(
        obj({ code: str({ example: '060101' }), description: str() }, [], {
          description:
            'Default service code (cTribNac) that fits the main activity. Only a suggestion: confirm it before using it. Null when no code is a sure match.',
        }),
      ),
    },
    ['openingDate'],
    { description: 'Empty text means the registry did not say.' },
  ),
  FiscalProfile: obj(
    {
      id: uuid(),
      tenantId: uuid(),
      companyId: uuid(),
      taxRegime: str({ enum: TAX_REGIME_KINDS }),
      simpleNational: bool(),
      specialTaxRegime: nullable(
        str({ enum: ['0', '1', '2', '3', '4', '5', '6'] }),
      ),
      ibsCbsRegularOption: bool(),
      ibsCbsRegularFrom: nullable(date()),
      simplesIssRate: nullable(str()),
      simplesApuracao: nullable(
        str({ enum: ['SN', 'ISS_MUNICIPAL', 'REGULAR'] }),
      ),
      validFrom: date({ description: 'Inclusive.' }),
      validUntil: nullable(
        date({ description: 'Exclusive. Null while the profile is open.' }),
      ),
      source: str(),
      reviewStatus: str({ enum: REVIEW_STATUS }),
      reviewedBy: nullable(str()),
      reviewedAt: nullable(dateTime()),
      createdAt: dateTime(),
    },
    ['simplesApuracao'],
  ),
  WithholdingRates: obj(
    {
      irrf: str(),
      pis: str(),
      cofins: str(),
      csll: str(),
      inss: str(),
    },
    ['irrf', 'pis', 'cofins', 'csll', 'inss'],
    { description: 'Percent strings, e.g. "1.5".' },
  ),
  ServiceTaxProfile: obj({
    id: uuid(),
    tenantId: uuid(),
    companyId: uuid(),
    name: str(),
    serviceCode: str(),
    municipalServiceCode: nullable(str()),
    nbsCode: nullable(str()),
    cst: nullable(str()),
    classCode: nullable(str()),
    operationIndicator: nullable(str()),
    operationNature: str({
      enum: ['SERVICE', 'GOODS', 'MIXED', 'PARTNER_SALON'],
    }),
    regimeApplicability: array(str({ enum: TAX_REGIME_KINDS })),
    incidenceMunicipalityCode: nullable(str()),
    issTaxation: nullable(str({ enum: ['NORMAL', 'FIXED', 'EXEMPT'] })),
    issRate: nullable(str()),
    issWithholdingDefault: bool(),
    withholdingPolicy: str({
      enum: ['UNKNOWN', 'NONE_CONFIRMED', 'CONFIGURED'],
    }),
    withholdingRates: ref('WithholdingRates'),
    effectiveFrom: date({ description: 'Inclusive.' }),
    effectiveUntil: nullable(date({ description: 'Exclusive.' })),
    classificationSource: str(),
    reviewStatus: str({ enum: REVIEW_STATUS }),
    catalogVersion: nullable(str()),
    pisCofinsCst: nullable(str()),
    approximateTaxRates: nullable(
      obj({ federal: str(), state: str(), municipal: str() }, ['state']),
    ),
    createdAt: dateTime(),
  }),
  NfeSettings: obj({
    companyId: uuid(),
    stateRegistration: nullable(str({ example: '110042490114' })),
    crt: nullable(
      int({ enum: [1, 4], description: '1 Simples Nacional, 4 MEI.' }),
    ),
    defaultSeries: int({ minimum: 0, maximum: 999 }),
    nfceDefaultSeries: int({
      minimum: 0,
      maximum: 999,
      description: 'Series of the NFC-e (model 65).',
    }),
    nfceAutoOffline: bool({
      deprecated: true,
      description:
        'Deprecated and ignored: the NFC-e is always issued off-line (contingency) by itself when the SEFAZ cannot be reached.',
    }),
    defaultNatOp: str({ example: 'Venda de mercadoria' }),
    defaultCsosn: str({ enum: ['102', '101', '400', '500'] }),
    pCredSN: nullable(
      num({
        minimum: 0,
        maximum: 100,
        description:
          'Credit rate of the Simples Nacional (percent); required to issue with CSOSN 101.',
      }),
    ),
    defaultOrigin: int({ minimum: 0, maximum: 8 }),
    defaultPisCst: str({ example: '49' }),
    defaultCofinsCst: str({ example: '49' }),
    enabledAt: nullable(dateTime()),
    missing: array(
      str({
        enum: [
          'address_street',
          'address_number',
          'address_district',
          'address_zip',
          'address_city_code',
          'address_state',
          'state_registration',
          'crt',
        ],
      }),
    ),
    registrationWarning: nullable(
      str({
        description:
          'Set only by `PUT`: the SEFAZ cadastro says the IE just saved will be refused. A warning, never a block.',
      }),
    ),
    readiness: {
      ...nullable({ type: 'object' }),
      allOf: [ref('NfeReadiness')],
      description:
        'Can the company issue NF-e/NFC-e? Live with `?check=sefaz`; otherwise the last conclusive answer kept, or `null` when never checked.',
    },
  }),
  NfeReadiness: obj({
    companyId: uuid(),
    ready: bool({
      description:
        'True only when nothing is missing and the SEFAZ says the IE is enabled.',
    }),
    status: str({
      enum: [
        'ready',
        'ie_suggested',
        'ie_choose',
        'no_registration',
        'not_enabled',
        'not_credentialed',
        'ie_mismatch',
        'unavailable',
        'sefaz_rejected',
        'no_certificate',
        'company_incomplete',
      ],
      description:
        '`unavailable`: the UF has no consulta or the SEFAZ did not answer (nothing is known; check the IE at the CCC). `sefaz_rejected`: the SEFAZ answered the consulta with a rejection; see `sefazCStat` and `sefazReason`.',
    }),
    message: str({
      description: 'The status in a plain pt-BR sentence, ready to show.',
    }),
    stateRegistration: nullable(str({ example: '110042490114' })),
    suggestedStateRegistration: nullable(
      str({
        description:
          'The one enabled IE the SEFAZ has for the CNPJ, when there is exactly one.',
      }),
    ),
    registrations: array(obj({ stateRegistration: str(), enabled: bool() })),
    sefazCStat: nullable(
      str({
        description: 'With `sefaz_rejected`: the cStat the SEFAZ answered.',
      }),
    ),
    sefazReason: nullable(
      str({
        description: 'With `sefaz_rejected`: the xMotivo the SEFAZ answered.',
      }),
    ),
    missing: array(str()),
    checkedAt: nullable(dateTime()),
  }),
  NfeValidation: obj(
    {
      valid: bool({ enum: [true] }),
      accessKeyPreview: str({
        minLength: 44,
        maxLength: 44,
        description:
          'The key the next NF-e would get. The number is only read, not reserved, and `cNF` is random, so a real emission gets another key.',
      }),
      xml: str({
        description:
          'The preview XML with a placeholder signature. Only with `includeXml=true`.',
      }),
      warnings: array(ref('MeiLimitWarning'), {
        description:
          'Only when the note would pass the yearly MEI limit. It never blocks the note.',
      }),
    },
    ['xml', 'warnings'],
  ),
  NfeAccepted: obj(
    {
      type: str({ enum: ['nfe', 'nfce'] }),
      id: uuid(),
      status: str({ enum: NFE_STATUS_VALUES }),
      replayed: bool({
        enum: [true],
        description:
          'Present (and true) when the same `Idempotency-Key` with the same body had already created this NF-e: nothing new was written.',
      }),
      warnings: array(ref('MeiLimitWarning'), {
        description:
          'Only when the note passes the yearly MEI limit. The note is issued all the same.',
      }),
    },
    ['replayed', 'warnings'],
  ),
  MeiLimitWarning: obj({
    code: str({ enum: ['MEI_LIMIT_EXCEEDED', 'MEI_LIMIT_TOLERANCE_EXCEEDED'] }),
    message: str({
      description:
        'Plain text in Portuguese and English with the amounts. Never blocks the note.',
    }),
  }),
  MeiLimit: obj(
    {
      applicable: bool({
        description:
          'False when the current fiscal profile of the company is not MEI: only `applicable` and `year` come back.',
      }),
      year: int({ example: 2026 }),
      limit: num({
        description:
          'Yearly limit in reais (`MEI_ANNUAL_LIMIT`, 81000 by default). Proportional in the year the company opened.',
      }),
      toleranceLimit: num({
        description:
          'Up to this value (20% above the limit) the MEI pays tax on the excess and becomes ME the next year. Above it the exclusion is retroactive to January.',
      }),
      proportional: bool({
        description:
          'True in the year the company opened: `limit / 12 x months open`, the opening month counting in full.',
      }),
      openingDate: nullable(date()),
      revenue: obj({
        total: num(),
        corvo: num({
          description:
            'NFS-e, NF-e and NFC-e issued by Corvo, authorized and not cancelled.',
        }),
        portal: num({
          description:
            'NFS-e issued outside Corvo that the national portal shows, minus the ones the portal cancelled.',
        }),
        manual: num({ description: 'What was typed as billed outside Corvo.' }),
      }),
      remaining: num({ description: 'Up to the limit; 0 once it is passed.' }),
      percentUsed: num({ description: 'Of the limit, one decimal.' }),
      status: str({
        enum: ['ok', 'near', 'exceeded', 'tolerance_exceeded'],
        description:
          '`near` from 80% of the limit, `exceeded` above 100%, `tolerance_exceeded` above 120%.',
      }),
      note: str({
        description:
          'NF-e and NFC-e issued outside Corvo only count when typed in manually.',
      }),
    },
    [
      'limit',
      'toleranceLimit',
      'proportional',
      'openingDate',
      'revenue',
      'remaining',
      'percentUsed',
      'status',
      'note',
    ],
  ),
  NfceOfflineAccepted: obj(
    {
      type: str({ enum: ['nfce'] }),
      id: uuid(),
      status: str({ enum: NFE_STATUS_VALUES }),
      replayed: bool({
        enum: [true],
        description:
          'Present (and true) on the `200` answer to a repeated `Idempotency-Key`: nothing new was issued.',
      }),
      accessKey: str({
        description:
          'The 44-character key of the NFC-e (`tpEmis` 9 at position 35).',
      }),
      qrCode: str({
        description:
          'The QR Code v3 text of the off-line NFC-e, with the signature of the issuer. It is printed on the DANFCE.',
      }),
      xmlUrl: str({
        description:
          'Path to download the signed XML (`GET /invoices/{id}/xml`).',
      }),
      pdfUrl: str({
        description:
          'Path to download the DANFCE with the notice "EMITIDA EM CONTINGÊNCIA" (`GET /invoices/{id}/pdf`).',
      }),
    },
    ['replayed'],
  ),
  NfeError: obj(
    {
      type: str({
        enum: ['communication', 'validation', 'configuration'],
        description:
          '`validation`: the SEFAZ rejected or denied the note, fix what the message says. `communication`: the SEFAZ did not answer; Corvo checks by the key, you do not resend. `configuration`: complete the company or the release.',
      }),
      code: str({
        description:
          'The cStat of a SEFAZ rejection (`225`), or a Corvo code (`SEFAZ_NO_ANSWER`, `SEFAZ_UNAVAILABLE`, `CERTIFICATE_NOT_FOUND`...).',
      }),
      message: str(),
      hint: str({ description: 'What to do about a known SEFAZ rejection.' }),
    },
    ['hint'],
  ),
  Nfe: obj(
    {
      type: str({
        enum: ['nfe', 'nfce'],
        description:
          '`nfe` (model 55) or `nfce` (model 65). An NFS-e has no `type` field: a document without it is an NFS-e.',
      }),
      id: uuid(),
      companyId: uuid(),
      environment: str({ enum: ['test', 'live'] }),
      model: int({ enum: [55, 65] }),
      status: str({ enum: NFE_STATUS_VALUES }),
      series: nullable(int()),
      number: nullable(
        int({
          description:
            'Assigned when the first attempt is made; it never changes.',
        }),
      ),
      accessKey: nullable(
        str({
          minLength: 44,
          maxLength: 44,
          description:
            'The 44-character key of the current attempt. A resubmission after a rejection draws a new key and keeps the number.',
        }),
      ),
      issuedAt: nullable(dateTime()),
      authorizedAt: nullable(dateTime()),
      protocol: nullable(str()),
      cStat: nullable(str()),
      xMotivo: nullable(str()),
      natOp: str(),
      recipient: nullable({
        type: 'object',
        additionalProperties: true,
        description:
          'The recipient as it went in the XML. `null` on a NFC-e sold to an unidentified consumer.',
      }),
      items: array({
        type: 'object',
        additionalProperties: true,
        description:
          'Each item with its amounts as 2-place strings and the Simples tax groups used. `fiscal` has what the fiscal engine filled: `vTotTrib`, `approximateTaxes` (IBPT), `pCredSN` and `vCredICMSSN` (CSOSN 101), `icms500`; null on a note issued before it.',
      }),
      totals: obj({
        vProd: str(),
        vDesc: str(),
        vFrete: str(),
        vSeg: str(),
        vOutro: str(),
        vNF: str(),
      }),
      payment: {
        type: 'object',
        additionalProperties: true,
        description: 'The payments (`tPag`, `amount`) and the change.',
      },
      additionalInfo: nullable(str()),
      externalId: nullable(str()),
      cancelReason: nullable(
        str({
          description: 'The justification of the cancellation asked for.',
        }),
      ),
      cancelRequestedAt: nullable(dateTime()),
      documentsReady: bool({
        description:
          'True once the XML (`nfeProc`) and the DANFE can be downloaded; they stay available after a cancellation.',
      }),
      documentsReadyAt: nullable(dateTime()),
      documentsStatus: str({
        enum: ['pending', 'ready'],
        description:
          'Same as for an NFS-e: `ready` once the XML and the DANFE are stored (the same as `documentsReady`).',
      }),
      stage: str({
        enum: [
          'pending',
          'authorized',
          'documents_ready',
          'completed',
          'failed',
          'cancelled',
        ],
        description:
          'Same as for an NFS-e: `completed` means authorized, documents ready and the requested e-mail resolved.',
      }),
      emailStatus: nullable(
        str({
          enum: ['queued', 'sent', 'failed'],
          description:
            'The e-mail with the XML and the DANFE to the recipient.',
        }),
      ),
      emailSentAt: nullable(dateTime()),
      attempt: int({
        description:
          'How many times the XML was built and signed (1 on the first send).',
      }),
      lastError: { ...nullable({ type: 'object' }), allOf: [ref('NfeError')] },
      nextCheckAt: nullable(
        dateTime({
          description: 'When Corvo looks at the SEFAZ again, if it does.',
        }),
      ),
      qrCode: nullable(
        str({
          description:
            'NFC-e only: the QR Code (`infNFeSupl`) of the current attempt. Absent on an NF-e.',
        }),
      ),
      urlChave: nullable(
        str({
          description:
            'NFC-e only: the address to consult the note by its key (`infNFeSupl`), exactly as the SEFAZ of the state publishes it: it may have no scheme (add `http://` to make a link). Absent on an NF-e.',
        }),
      ),
      modFrete: int({
        enum: [0, 1, 2, 3, 4, 9],
        description:
          'NF-e only: the freight mode (`modFrete`) of the note: 0 sender (CIF), 1 recipient (FOB), 2 third party, 3 and 4 own transport of the sender or the recipient, 9 no transport. Absent on a NFC-e.',
      }),
      emissionType: int({
        description:
          'NF-e only: the `tpEmis` of the current key. `1` normal, `6` issued through the SVC-AN and `7` through the SVC-RS (the SEFAZ Virtual de Contingência, used when the SEFAZ of the state is out). Absent on a NFC-e.',
      }),
      contingencyAt: nullable(
        dateTime({
          description:
            'When it was issued in contingency (`dhCont`): off-line for a NFC-e (`tpEmis` 9) or through the SVC for a NF-e (`tpEmis` 6 or 7). `null` when it was issued normally.',
        }),
      ),
      contingencyReason: nullable(
        str({
          description:
            'The reason of the contingency emission (`xJust`), for a NFC-e off-line or a NF-e through the SVC.',
        }),
      ),
      contingencyDeadlineAt: nullable(
        dateTime({
          description:
            'NFC-e only: the limit (24 hours) to transmit an off-line NFC-e. Corvo warns by e-mail and webhook after 20 hours.',
        }),
      ),
      fiscalEvents: array(ref('NfeEvent'), {
        description:
          'NF-e only, and only on `GET /invoices/{id}`: the cancellation and the correction letters (CC-e) with their own `status` (`pending`, `registered` or `rejected`), `protocol` and dates, oldest first. Absent on a list and on a NFC-e.',
      }),
      createdAt: dateTime(),
      updatedAt: dateTime(),
    },
    [
      'fiscalEvents',
      'qrCode',
      'urlChave',
      'modFrete',
      'emissionType',
      'contingencyAt',
      'contingencyReason',
      'contingencyDeadlineAt',
    ],
  ),
  NfseInvoiceRequest: {
    allOf: [
      ref('CreateInvoice'),
      {
        type: 'object',
        properties: {
          type: str({
            enum: ['nfse'],
            default: 'nfse',
            description:
              'Optional: without it the request is an NFS-e, exactly as before.',
          }),
        },
      },
    ],
  },
  NfeInvoiceRequest: {
    allOf: [
      ref('NfeRequest'),
      {
        type: 'object',
        required: ['type'],
        properties: {
          type: str({
            enum: ['nfe'],
            description: 'Selects the NF-e (model 55) instead of the NFS-e.',
          }),
          competenceDate: str({
            format: 'date',
            description:
              'Only with `options.type` `SCHEDULE` or `RECURRING`: the day of the first run, from tomorrow on.',
          }),
          options: {
            type: 'object',
            description:
              'Only to schedule: `type` `SCHEDULE` (once) or `RECURRING` (needs `recurrence.frequency`). Same rules as the NFS-e. A NFC-e cannot be scheduled (`422 INVOICE_OPERATION_NOT_SUPPORTED`).',
            properties: {
              type: str({ enum: ['SCHEDULE', 'RECURRING'] }),
              recurrence: {
                type: 'object',
                required: ['frequency'],
                properties: {
                  frequency: str({ enum: ['WEEKLY', 'BIWEEKLY', 'MONTHLY'] }),
                  endsOn: str({ format: 'date' }),
                },
              },
            },
          },
        },
      },
    ],
  },
  NfceInvoiceRequest: {
    allOf: [
      ref('NfceRequest'),
      {
        type: 'object',
        required: ['type'],
        properties: {
          type: str({
            enum: ['nfce'],
            description:
              'Selects the NFC-e (model 65, sale to the final consumer) instead of the NFS-e.',
          }),
        },
      },
    ],
  },
  InvoiceSummary: obj(
    {
      id: uuid(),
      type: str({ enum: ['nfse', 'nfe', 'nfce'] }),
      companyId: uuid(),
      environment: str({ enum: ['test', 'live'] }),
      status: str({
        description:
          'The state, in the vocabulary of the type (NFS-e or NF-e statuses).',
      }),
      number: nullable(int({ description: 'NFS-e number or NF-e number.' })),
      accessKey: nullable(str()),
      amount: nullable(
        str({
          description: 'Gross amount (NFS-e) or `vNF` (NF-e), a decimal text.',
          example: '150.00',
        }),
      ),
      externalId: nullable(str()),
      issuedAt: nullable(dateTime()),
      createdAt: dateTime(),
      customerName: nullable(
        str({
          description:
            'Who the note is for; null on a sale to an unidentified consumer.',
        }),
      ),
      description: nullable(
        str({
          description: 'The service (NFS-e) or the first item (NF-e, NFC-e).',
        }),
      ),
      itemCount: nullable(int({ description: 'NF-e and NFC-e only.' })),
      scheduledFor: nullable(dateTime()),
      portalFlag: nullable(
        str({
          description: 'NFS-e only: what the national portal says of the note.',
        }),
      ),
      errorCode: nullable(
        str({ description: 'Only on `rejected`, `denied` and `failed`.' }),
      ),
      errorMessage: nullable(str()),
    },
    [],
    {
      description:
        'What `GET /invoices?type=all` shows of each document. Read the whole document with `GET /invoices/{id}`.',
    },
  ),
  NfeDownloadLink: obj({
    downloadUrl: str({ format: 'uri' }),
    expiresAt: dateTime(),
    fileName: str(),
    mimeType: str({ enum: ['application/pdf', 'application/xml'] }),
  }),
  NfeEvent: obj({
    id: uuid(),
    documentId: uuid(),
    type: str({ enum: ['cancellation', 'correction'] }),
    tpEvento: str({
      enum: ['110111', '110110'],
      description: '110111 cancellation, 110110 correction letter (CC-e).',
    }),
    sequence: int({
      description:
        '`nSeqEvento`: always 1 for a cancellation; the n-th letter for a correction (at most 20).',
    }),
    status: str({
      enum: ['pending', 'pending_check', 'registered', 'rejected'],
      description:
        '`pending_check`: the SEFAZ did not answer; Corvo checks by the key and does not send another.',
    }),
    text: nullable(
      str({ description: 'The justification or the correction.' }),
    ),
    protocol: nullable(str()),
    cStat: nullable(str()),
    xMotivo: nullable(str({ description: 'The SEFAZ reason, as it came.' })),
    createdAt: dateTime(),
    updatedAt: dateTime(),
  }),
  NfeTimelineEntry: obj({
    kind: str({
      enum: ['status', 'event'],
      description:
        '`status`: the NF-e moved to `status`. `event`: a correction letter, in its own `status`. A cancellation is not a separate entry: the request is the `cancelling` entry (justification in `text`) and the SEFAZ answer is in the `cancelled` entry, or in the entry that goes back to `authorized` when it refuses.',
    }),
    at: dateTime(),
    status: str(),
    from: nullable(str()),
    tpEvento: nullable(str()),
    sequence: nullable(int()),
    eventId: nullable(uuid()),
    text: nullable(
      str({
        description:
          'The justification of a cancellation request or the text of a correction letter.',
      }),
    ),
    cStat: nullable(
      str({ description: 'Only when the SEFAZ answered on this entry.' }),
    ),
    xMotivo: nullable(str()),
  }),
  CalculationWarning: obj({
    code: str({ example: 'IBPT_TABLE_MISSING' }),
    message: str(),
  }),
  ProductCalculation: obj(
    {
      items: array(
        obj({
          nItem: int({ minimum: 1 }),
          vProd: str({ description: 'Item amount, 2 decimal places.' }),
          vTotTrib: nullable(
            str({
              description:
                'Approximate taxes of the item (Lei 12.741/2012): the value you sent, or the IBPT total; null when unknown.',
            }),
          ),
          icmsSn: obj(
            {
              csosn: str({ example: '102' }),
              pCredSN: str({ description: 'Credit rate, CSOSN 101 only.' }),
              vCredICMSSN: str({
                description: 'Credit amount, CSOSN 101 only.',
              }),
            },
            ['pCredSN', 'vCredICMSSN'],
          ),
          approximateTaxes: nullable(
            obj({
              federal: str(),
              state: str(),
              municipal: str(),
              total: str(),
              percent: str(),
              source: str({ enum: ['IBPT'] }),
              version: str(),
            }),
          ),
          ibsCbs: nullable({
            type: 'object',
            additionalProperties: true,
            description:
              'The IBS/CBS group of the item; null while the NF-e does not require it.',
          }),
          warnings: array(ref('CalculationWarning')),
        }),
      ),
      totals: obj({
        vProd: str(),
        vTotTrib: nullable(str()),
        vTotTribPercent: nullable(str()),
        vCredICMSSN: str(),
        ibsCbs: nullable({ type: 'object', additionalProperties: true }),
      }),
      warnings: array(ref('CalculationWarning'), {
        description: 'Warnings that belong to no single item.',
      }),
    },
    [],
  ),
  NfeInutilization: obj(
    {
      id: uuid(),
      companyId: uuid(),
      environment: str({ enum: ['test', 'live'] }),
      model: int({ enum: [55, 65] }),
      series: int(),
      start: int(),
      end: int(),
      justification: str(),
      status: str({
        enum: ['pending', 'homologada', 'rejected'],
        description:
          '`homologada`: the SEFAZ voided the range. `rejected`: it refused, and the range is free for a new request.',
      }),
      protocol: nullable(str()),
      cStat: nullable(str()),
      xMotivo: nullable(str()),
      createdAt: dateTime(),
      updatedAt: dateTime(),
      replayed: bool({
        enum: [true],
        description:
          'Present when the same `Idempotency-Key` with the same body had already created this request.',
      }),
    },
    ['replayed'],
  ),
  NfeNumberGap: obj({
    companyId: uuid(),
    series: int(),
    start: int(),
    end: int({
      description: 'Inclusive: a single number has `start` = `end`.',
    }),
  }),
  DpsSequence: obj({
    series: str({ example: '00001' }),
    lastNumber: int({
      format: 'int64',
      minimum: 0,
      description: 'The last DPS number used (0 when none yet).',
    }),
  }),
  DpsNumberingCheck: obj({
    series: str({ example: '00001' }),
    nextNumber: int({
      format: 'int64',
      description: 'The number the next note would take.',
    }),
    usedNumbers: {
      type: 'array',
      items: int({ format: 'int64' }),
      description:
        'Numbers, from `nextNumber` on, that the government already has.',
    },
    suggestedNext: int({
      format: 'int64',
      description: 'First number that is free for sure.',
    }),
    moreMayBeUsed: bool({
      description:
        'True when every number asked was used, so more may be used after `suggestedNext`.',
    }),
    checkedAt: nullable(dateTime()),
  }),
  AccountantSettings: obj({
    email: nullable(str({ format: 'email' })),
    lastSentMonth: nullable(
      str({ example: '2026-10', pattern: '^\\d{4}-\\d{2}$' }),
    ),
  }),
  AccountantSettingsUpdate: obj({
    email: nullable(str({ format: 'email' })),
    lastSentMonth: nullable(str({ example: '2026-10' })),
    testEmailSent: bool({
      description:
        'True when a short hello was sent to the new address (live companies only, once per address).',
    }),
  }),
  AccountantSend: obj({
    id: uuid(),
    month: str({ example: '2026-10' }),
    recipient: str({ format: 'email' }),
    invoiceCount: int(),
    totalCents: int(),
    status: str({
      enum: ['sent', 'skipped-empty', 'skipped-too-large', 'failed'],
    }),
    trigger: str({ enum: ['scheduled', 'manual', 'mcp-or-api'] }),
    createdAt: dateTime(),
  }),
  AccountantSendResult: obj({
    status: str({
      enum: [
        'sent',
        'skipped-test',
        'skipped-no-email',
        'skipped-empty',
        'skipped-too-large',
        'skipped-already-sent',
      ],
      description:
        '`sent` means queued for e-mail (not proof of delivery). Every `skipped-*` means nothing was sent.',
    }),
  }),
  PackageSummary: obj({
    month: str({ example: '2026-10' }),
    count: int(),
    total: str({
      pattern: '^\\d+\\.\\d{2}$',
      example: '1234.50',
      description:
        'Sum of the gross amount of the authorized notes, in BRL, as a decimal string with two places.',
    }),
    limit: int({ description: 'Most notes a package can hold.' }),
    companyName: str(),
    companyTaxId: str(),
  }),
  PortalStatus: obj({
    environment: str({ enum: ['test', 'live'] }),
    available: bool({
      description:
        'False while emission is paused because the national portal stopped answering; invoices wait in the queue.',
    }),
    since: nullable(dateTime()),
    retryAt: nullable(dateTime()),
    authorities: array(
      obj({
        authority: str({
          example: 'nfe-sp-2',
          description:
            'An NF-e authority and environment: `nfe-<authority>-<tpAmb>`, `tpAmb` 1 production or 2 homologation.',
        }),
        available: bool(),
        since: nullable(dateTime()),
        retryAt: nullable(dateTime()),
      }),
      { description: 'The NF-e authorities already used by emissions.' },
    ),
    connection: obj({
      state: str({
        enum: [
          'ok',
          'portal_down',
          'gov_unreachable_from_us',
          'no_internet',
          'emission_failures',
        ],
        description:
          'What the connection tests see: `portal_down` when the national portal is down, or a problem on the Corvo side (`gov_unreachable_from_us`, `no_internet`, `emission_failures`). Invoices wait in the queue and are sent once the connection is back.',
      }),
      since: nullable(dateTime()),
      ourSide: bool({
        description:
          'True when the trouble is on the Corvo side, not the portal.',
      }),
      authorities: array(
        obj({
          authority: str({
            example: 'nfe-sp-2',
            description:
              'An enabled SEFAZ authority and environment, named like the breaker list above.',
          }),
          reachable: bool({
            description: 'True when the last TCP probe reached its host.',
          }),
          checkedAt: dateTime(),
        }),
        {
          description:
            'What the last connection probe saw for each enabled SEFAZ authority; empty when none is enabled or the data is not available.',
        },
      ),
    }),
  }),
  Certificate: obj(
    {
      id: uuid(),
      companyId: nullable(
        uuid({
          description:
            'The company the certificate was uploaded for; null for an office certificate shared by several companies.',
        }),
      ),
      purpose: str({
        enum: ['company', 'proxy'],
        description:
          '`company`: the own certificate of the company. `proxy`: an office certificate shared by several companies.',
      }),
      serialNumber: str(),
      issuer: str(),
      subject: str({
        description:
          'The subject of the certificate. For an office certificate only the name of the holder, never the CPF or CNPJ.',
      }),
      fingerprint: str(),
      validFrom: dateTime(),
      validUntil: dateTime(),
      status: str({ description: 'For example `active` or `expired`.' }),
      createdAt: dateTime(),
    },
    [],
    {},
  ),

  ProxyCertificate: obj({
    id: uuid(),
    purpose: str({ enum: ['proxy'] }),
    status: str({ enum: ['active', 'expired', 'revoked'] }),
    serialNumber: str(),
    issuer: str(),
    validFrom: dateTime(),
    validUntil: dateTime(),
    holderName: str({
      description: 'The name of the certificate holder, never the CPF or CNPJ.',
    }),
    holderKind: str({ enum: ['cpf', 'cnpj', 'unknown'] }),
    companiesCount: int({
      description: 'How many companies issue with this certificate.',
    }),
    createdAt: dateTime(),
  }),
  ReplacedProxyCertificate: {
    allOf: [
      ref('ProxyCertificate'),
      obj({
        movedCompanies: int({
          description: 'How many companies moved to the new certificate.',
        }),
        holderChanged: bool({
          description:
            'True when the new certificate belongs to a different holder than the old one: check that the power of attorney also covers it.',
        }),
      }),
    ],
  },

  // --- Invoices ------------------------------------------------------------
  InvoiceEvent: obj({
    id: uuid(),
    invoiceId: uuid(),
    fromStatus: nullable(str({ description: 'An invoice status.' })),
    toStatus: str({ description: 'An invoice status.' }),
    reason: nullable(str()),
    createdAt: dateTime(),
    source: nullable(str({ enum: ['portal'] })),
    portalEvent: nullable(
      str({ description: 'Portal event type, such as REJEICAO_TOMADOR.' }),
    ),
    portalNsu: nullable(str()),
  }),
  InvoiceDownloadUrl: obj({
    downloadUrl: str({ format: 'uri' }),
    expiresAt: dateTime(),
    fileName: str(),
    mimeType: str({ enum: ['application/pdf', 'application/xml'] }),
  }),
  InvoiceEmailRequest: obj({
    emailId: str(),
    status: str({ example: 'queued' }),
  }),
  InvoiceReviewResult: obj({
    results: array(
      {
        oneOf: [
          obj({ id: uuid(), outcome: str({ enum: ['accepted'] }) }),
          obj({
            id: uuid(),
            outcome: str({ enum: ['skipped'] }),
            reason: str({
              enum: [
                'not_found',
                'not_in_manual_review',
                'changed',
                'dps_used_by_other_nfse',
              ],
              description:
                '`dps_used_by_other_nfse`: retry refused because the portal already has this DPS number on another NFS-e; discard the invoice and issue the sale again (it gets a new number).',
            }),
          }),
        ],
      },
      { description: 'One entry per distinct id sent, in the order sent.' },
    ),
  }),
  CustomerAddress: obj({
    street: str(),
    number: str(),
    complement: nullable(str()),
    district: str(),
    zip: str({ description: 'CEP, 8 digits.' }),
    cityCode: str({ description: 'IBGE city code, 7 digits.' }),
    city: str(),
    state: str({ description: 'UF, 2 letters.' }),
  }),
  SavedForeignCustomer: obj(
    {
      taxId: str({ description: 'Tax id in the customer country (NIF).' }),
      noTaxIdReason: str({
        enum: ['exempt', 'not_required'],
        description: 'Why the customer has no NIF (DPS cNaoNIF).',
      }),
      country: str({ description: 'ISO 3166-1 alpha-2, never BR.' }),
      postalCode: str(),
      city: str(),
      region: str(),
      street: str(),
      number: str(),
      district: str(),
      complement: str(),
    },
    ['taxId', 'noTaxIdReason', 'complement'],
  ),
  SavedCustomer: obj(
    {
      id: uuid({
        description:
          'Identifier of the saved customer; use it in `/customers/{id}` for a customer abroad.',
      }),
      taxId: nullable(
        str({
          description:
            'CPF or CNPJ, digits only. Null for a customer abroad (see `foreign`).',
        }),
      ),
      foreign: {
        ...nullable({ type: 'object' }),
        allOf: [ref('SavedForeignCustomer')],
      },
      name: str(),
      email: nullable(str({ format: 'email' })),
      address: {
        ...nullable({ type: 'object' }),
        allOf: [ref('CustomerAddress')],
      },
      indIeDest: nullable(
        int({
          enum: [1, 2, 9],
          description: '1 contributor, 2 exempt, 9 non-contributor.',
        }),
      ),
      stateRegistration: nullable(str()),
      lastUsedAt: dateTime(),
      createdAt: dateTime(),
      updatedAt: dateTime(),
    },
    ['foreign'],
  ),
  ServiceFavorite: obj({
    id: uuid(),
    tenantId: uuid(),
    companyId: uuid(),
    kind: str({
      enum: ['service', 'product'],
      description:
        'A service fills the NFS-e; a product fills the NF-e and NFC-e items.',
    }),
    label: str(),
    description: str(),
    serviceCode: nullable(str({ description: 'Service only.' })),
    amountCents: nullable(int({ description: 'Default amount, in cents.' })),
    municipalityCode: nullable(str()),
    code: nullable(str({ description: 'Product: your own code.' })),
    gtin: nullable(str()),
    ncm: nullable(str({ description: 'Product: 8 digits.' })),
    cest: nullable(str()),
    cfop: nullable(
      str({ description: 'Product: CFOP for a buyer in the company state.' }),
    ),
    cfopInterstate: nullable(
      str({ description: 'Product: CFOP for a buyer in another state.' }),
    ),
    unit: nullable(str()),
    unitPrice: nullable(
      num({ description: 'Product: price of one unit, in reais.' }),
    ),
    csosn: nullable(str({ enum: ['102', '101', '400', '500'] })),
    origin: nullable(int()),
    createdAt: dateTime(),
  }),

  ProductBatchResult: obj({
    results: array(
      obj(
        {
          index: int({ description: 'Position of the item, from 0.' }),
          status: str({ enum: ['created', 'updated', 'error'] }),
          id: uuid({ description: 'The saved product.' }),
          errors: array(
            obj(
              {
                field: str(),
                code: str(),
                message: str(),
              },
              ['field'],
            ),
          ),
        },
        ['id', 'errors'],
      ),
    ),
    created: int(),
    updated: int(),
    errors: int(),
  }),

  NfeMarketplace: obj({
    id: uuid(),
    companyId: uuid(),
    name: str({ description: 'How you call it, e.g. "TikTok Shop".' }),
    cnpj: str({
      description: 'CNPJ of the platform, 14 characters without punctuation.',
    }),
    storeId: str({
      description: 'Your store id on the platform (NF-e `idCadIntTran`).',
    }),
    createdAt: dateTime(),
  }),

  // --- Schedules (snake_case) ---------------------------------------------
  // ScheduleResponseDto and ScheduleRunResponseDto are DTO classes.

  // --- Imports (snake_case) ------------------------------------------------
  ImportStart: obj({
    id: uuid(),
    status: str({
      enum: ['processing', 'ready', 'emitting', 'done', 'failed'],
    }),
    duplicate_of: nullable(
      uuid({
        description:
          'Set when the same file was already imported: that import.',
      }),
    ),
  }),
  ImportCounters: obj({
    total: int(),
    valid: int(),
    invalid: int(),
    accepted: int(),
    authorized: int(),
    awaiting_credits: int({
      description:
        'Turned away because credits or the plan limit ran out: not an error, emit again.',
    }),
    valid_amount: num({ description: 'BRL, rows ready to emit.' }),
    awaiting_amount: num(),
    failed: int(),
    pending: int(),
    authorized_amount: num(),
    pending_amount: num(),
    failed_amount: num(),
  }),
  ImportJob: obj({
    id: uuid(),
    status: str({
      enum: ['processing', 'ready', 'emitting', 'done', 'failed'],
    }),
    file_name: str(),
    company_id: nullable(uuid()),
    error_code: nullable(str()),
    rows_expected: nullable(int()),
    unknown_columns: array(str(), {
      description: 'Header names of the file that matched no column (ignored).',
    }),
    emit_started_at: nullable(dateTime()),
    emit_finished_at: nullable(dateTime()),
    created_at: dateTime(),
    counters: ref('ImportCounters'),
  }),
  ImportRow: obj({
    line: int({ description: 'Line of the file, starting at 1.' }),
    data: { type: 'object', additionalProperties: true },
    status: str({
      enum: ['valid', 'invalid', 'queued', 'accepted', 'rejected'],
    }),
    error_code: nullable(str()),
    error_message: nullable(str()),
    invoice_id: nullable(uuid()),
  }),

  // --- Webhooks ------------------------------------------------------------
  WebhookEventType: str({
    enum: [
      'nfse.invoice.authorized',
      'nfse.invoice.rejected',
      'nfse.invoice.failed',
      'nfse.invoice.reconciliation_required',
      'nfse.invoice.manual_review',
      'nfse.invoice.documents_ready',
      'nfse.invoice.email_sent',
      'nfse.invoice.email_failed',
      'nfse.invoice.fiscal_discrepancy',
      'nfse.invoice.cancelled',
      'nfse.invoice.cancellation_rejected',
      'nfse.invoice.taker_rejected',
      'nfe.document.authorized',
      'nfe.document.rejected',
      'nfe.document.denied',
      'nfe.document.failed',
      'nfe.document.reconciliation_required',
      'nfe.document.manual_review',
      'nfe.document.documents_ready',
      'nfe.document.email_sent',
      'nfe.document.email_failed',
      'nfe.document.cancelled',
      'nfe.document.cancellation_rejected',
      'nfe.document.corrected',
      'nfe.inutilization.completed',
      'nfe.inutilization.rejected',
      'nfce.document.authorized',
      'nfce.document.rejected',
      'nfce.document.denied',
      'nfce.document.failed',
      'nfce.document.reconciliation_required',
      'nfce.document.manual_review',
      'nfce.document.documents_ready',
      'nfce.document.email_sent',
      'nfce.document.email_failed',
      'nfce.document.cancelled',
      'nfce.document.cancellation_rejected',
      'nfce.inutilization.completed',
      'nfce.inutilization.rejected',
      'nfce.contingency.deadline_near',
      'nfe.contingency.entered',
      'nfe.contingency.exited',
    ],
  }),
  Webhook: obj({
    id: uuid(),
    url: str({ format: 'uri' }),
    events: array(ref('WebhookEventType')),
    environment: nullable(
      str({
        enum: ['test', 'live'],
        description:
          'Set when an API key created it: it then only gets events of that environment.',
      }),
    ),
    active: bool(),
    createdAt: dateTime(),
    updatedAt: dateTime(),
  }),
  WebhookWithSecret: {
    allOf: [
      ref('Webhook'),
      obj({
        secret: str({
          description:
            'Signing secret. Shown only in this response: store it to verify deliveries.',
        }),
      }),
    ],
  },
  WebhookTestResult: {
    oneOf: [
      obj({ sent: bool({ enum: [true] }) }),
      obj({
        sent: bool({ enum: [false] }),
        statusCode: nullable(int()),
        error: str(),
      }),
    ],
  },
  WebhookRetried: obj({ retried: bool({ enum: [true] }) }),
  WebhookDelivery: obj(
    {
      id: uuid(),
      tenantId: uuid(),
      webhookConfigId: uuid(),
      invoiceId: uuid(),
      documentId: uuid({
        description:
          'The NF-e the event is about (`nfe.*` events); `invoiceId` is absent for them.',
      }),
      eventType: str(),
      environment: str({ enum: ['test', 'live'] }),
      url: str({ format: 'uri' }),
      workspaceId: uuid({
        description:
          'Only on a delivery to your webhooks for an event of a workspace that uses your plan: that workspace.',
      }),
      payload: ref('WebhookEvent'),
      statusCode: int(),
      responseBody: str(),
      errorMessage: str(),
      status: str({
        enum: ['pending', 'sent', 'delayed', 'failed', 'manual_retry'],
      }),
      durationMs: int(),
      retryCount: int(),
      nextRetryAt: dateTime(),
      lastError: str(),
      createdAt: dateTime(),
    },
    [
      'invoiceId',
      'documentId',
      'workspaceId',
      'payload',
      'statusCode',
      'responseBody',
      'errorMessage',
      'durationMs',
      'nextRetryAt',
      'lastError',
    ],
  ),
  WebhookEvent: obj(
    {
      id: str(),
      type: str({
        description: 'One of `WebhookEventType`, or `webhook.test`.',
      }),
      environment: str({ enum: ['test', 'live'] }),
      createdAt: dateTime(),
      workspaceId: uuid({
        description:
          'The workspace where the event happened. Always sent; absent only on events stored before contract 0.7.0.',
      }),
      data: { type: 'object', additionalProperties: true },
    },
    ['workspaceId'],
  ),
  WebhookStats: obj({
    total: int(),
    sent: int(),
    failed: int(),
    pending: int(),
    delayed: int(),
  }),

  // --- Workspaces ----------------------------------------------------------
  Workspace: obj({
    id: uuid({ description: 'Send it in the `Corvo-Workspace` header.' }),
    name: str(),
    externalId: nullable(str({ description: 'Your own reference.' })),
    monthlyLimit: nullable(
      int({ description: 'Notes per billing period; null = no limit.' }),
    ),
    used: int({ description: 'Notes used in the current billing period.' }),
    remaining: nullable(
      int({
        description: 'Notes left under `monthlyLimit`; null without a limit.',
      }),
    ),
    createdAt: dateTime(),
  }),
  WorkspaceUsageRow: obj({
    id: uuid(),
    name: str(),
    externalId: nullable(str()),
    monthlyLimit: nullable(int()),
    used: int(),
    remaining: nullable(int()),
    isPrincipal: bool({
      description: 'True for the workspace of the plan itself.',
    }),
  }),
  WorkspaceUsageReport: obj({
    periodStart: dateTime(),
    periodEnd: dateTime(),
    included: nullable(
      int({
        description:
          'Notes of the plan in the period; null with the key of a workspace that uses another one.',
      }),
    ),
    used: int({ description: 'Notes used in the period, all rows together.' }),
    remaining: nullable(int()),
    unlimited: bool({
      description:
        'No limit of notes. `included` and `remaining` then show 999999.',
    }),
    services: ref('NoteQuota'),
    products: ref('NoteQuota'),
    packRemaining: int(),
    workspaces: array(ref('WorkspaceUsageRow')),
  }),

  // --- Credits and billing -------------------------------------------------
  NoteQuota: obj({
    included: nullable(
      int({ description: 'Plan quota of the period; null = no limit.' }),
    ),
    used: int(),
    reserved: int({ description: 'Notes still being issued.' }),
    remaining: nullable(
      int({
        description:
          'Quota notes left, without avulsos and packs; null = no limit.',
      }),
    ),
    unlimited: bool(),
  }),
  ProductNoteQuota: obj({
    included: nullable(int()),
    used: int(),
    reserved: int(),
    remaining: nullable(int()),
    unlimited: bool(),
    canEmit: bool({
      description: 'Whether another NF-e or NFC-e can be issued now.',
    }),
  }),
  CreditBalance: obj({
    balance: int({
      description: 'Notes available: plan notes left plus loose notes.',
    }),
    planRemaining: int(),
    avulsoBalance: int({
      description: 'Loose (one-off) notes bought separately.',
    }),
    hardLimit: int(),
    unlimited: bool({
      description:
        'No limit of notes. `planRemaining` and `hardLimit` then show 999999.',
    }),
    services: ref('NoteQuota'),
    products: ref('NoteQuota'),
    packRemaining: int({
      description: 'NF-e/NFC-e left in packs already paid with avulsos.',
    }),
  }),
  CreditTransaction: obj(
    {
      id: uuid(),
      tenantId: uuid(),
      amount: int(),
      type: str({
        enum: [
          'purchase',
          'subscription_charge',
          'topup',
          'overage',
          'invoice_authorized',
          'invoice_rejected',
          'expiration',
          'message_sent',
          'refund',
          'adjustment',
          'bonus',
        ],
      }),
      description: str(),
      metadata: { type: 'object', additionalProperties: true },
      amountBrlCents: int(),
      unitPriceCentsApplied: int(),
      planIdSnapshot: str(),
      source: str({ enum: ['subscription', 'avulso', 'bonus', 'shared'] }),
      reservedInvoiceId: uuid(),
      periodId: str(),
      isReservation: bool(),
      relatedTransactionId: uuid(),
      createdAt: dateTime(),
    },
    [
      'description',
      'metadata',
      'amountBrlCents',
      'unitPriceCentsApplied',
      'planIdSnapshot',
      'source',
      'reservedInvoiceId',
      'periodId',
      'isReservation',
      'relatedTransactionId',
    ],
  ),
  Plan: obj({
    id: uuid(),
    slug: str({
      enum: ['free', 'self-hosted', 'solo', 'equipe', 'empresa', 'escala'],
    }),
    name: str(),
    description: str(),
    monthlyCreditAllowance: int({
      description:
        'Service notes (NFS-e) included per month; 999999 when unlimited.',
    }),
    productNoteAllowance: int({
      description: 'NF-e and NFC-e included per month, together.',
    }),
    unlimitedNotes: bool(),
    dailyLimit: nullable(int()),
    maxActiveCompanies: int(),
    creditUnitPriceCents: int({
      description: 'Price of each note above the allowance.',
    }),
    throughputRps: num(),
    includesWebhooks: bool(),
    includesXmlDownload: bool(),
    includesPdfDownload: bool(),
    includesApiKeys: bool(),
    supportTier: str({ enum: ['community', 'email', 'priority'] }),
    active: bool(),
    createdAt: dateTime(),
    updatedAt: dateTime(),
  }),
  PurchasePreview: obj({
    units: int(),
    unitPriceCents: int(),
    totalCents: int(),
  }),
  PlanPrice: obj({
    slug: str({ enum: ['solo', 'equipe', 'empresa', 'escala'] }),
    name: str(),
    monthlyAllowance: int({
      description:
        'Service notes (NFS-e) included per month; 999999 when unlimited.',
    }),
    productNoteAllowance: nullable(
      int({ description: 'NF-e and NFC-e per month; null = no limit.' }),
    ),
    unlimited: bool(),
    basePriceCents: int({ description: 'Full monthly price, in centavos.' }),
    monthlyEquivalentCents: int({
      description:
        'Price per month in the chosen cycle (the annual cycle is discounted).',
    }),
    chargeTotalCents: int({
      description: 'What is charged at once for the chosen cycle.',
    }),
    currency: str({ enum: ['BRL'] }),
  }),
  BillingPlan: obj({
    plan: obj({
      slug: str({
        enum: ['free', 'self-hosted', 'solo', 'equipe', 'empresa', 'escala'],
      }),
      name: str(),
      monthly_allowance: int(),
      product_note_allowance: nullable(int()),
      unlimited_notes: bool(),
      daily_limit: nullable(int()),
      max_active_companies: int(),
      monthly_price_cents: int(),
    }),
    subscription: obj({
      status: str({
        description:
          'Subscription status from the payment provider, or `none`.',
      }),
      paid_until: nullable(dateTime()),
      cancel_at_period_end: bool(),
      scheduled_plan: nullable(str()),
      blocked: bool({
        description: 'True when the plan lapsed and cannot issue.',
      }),
      stripe_portal_available: bool(),
      stripe_subscription: bool(),
      pix_subscription: nullable(
        obj(
          {
            status: str({ enum: ['active', 'pending'] }),
            planSlug: str(),
            brCode: nullable(str()),
            paymentLinkUrl: nullable(str()),
            paymentId: str(),
          },
          ['paymentId'],
        ),
      ),
    }),
    usage: obj(
      {
        hard_limit: int(),
        avulso_balance: int(),
        credits_used: int(),
        credits_reserved: int(),
        credits_remaining: int(),
        monthly_allowance: int(),
        daily_usage: int(),
        daily_limit: nullable(int()),
        active_companies: int({
          description:
            'Live (production) companies that were not deleted; test companies are not counted.',
        }),
        max_active_companies: int({
          description:
            'Live companies the plan allows (999999 means no limit); informative, it blocks no emission.',
        }),
        period_start: dateTime(),
        period_end: dateTime(),
        unlimited: bool(),
        services: ref('NoteQuota'),
        products: ref('ProductNoteQuota'),
        pack_remaining: int(),
        notes_emitted: int({
          description: 'Every note of the period, both types.',
        }),
      },
      ['period_start', 'period_end'],
    ),
  }),
  QuotaStatus: obj(
    {
      canEmit: bool(),
      reason: str({
        enum: [
          'no_credits',
          'daily_limit_exceeded',
          'company_limit_exceeded',
          'plan_blocked',
          'workspace_limit_reached',
        ],
        description: 'Why `canEmit` is false.',
      }),
      creditsRemaining: int(),
      avulsoBalance: int(),
      creditsUsed: int(),
      creditsReserved: int(),
      monthlyAllowance: int(),
      dailyUsage: int(),
      dailyLimit: nullable(int()),
      activeCompanies: int({
        description:
          'Companies of the workspace in the live (production) environment that were not deleted. Test (homologação) companies are not counted, whatever their status. It is informative: it does not block an emission.',
      }),
      maxActiveCompanies: int({
        description:
          'Live companies the plan allows (999999 means no limit). The plan of a workspace with only avulso credits is the free one (1). It is informative: no emission is refused for exceeding it.',
      }),
      periodStart: nullable(dateTime()),
      periodEnd: nullable(dateTime()),
      unlimited: bool({
        description:
          'No limit of notes. `creditsRemaining` and `monthlyAllowance` then show 999999.',
      }),
      services: ref('NoteQuota'),
      products: ref('ProductNoteQuota'),
      packRemaining: int(),
      shared: bool({
        description:
          'Present when the workspace spends the notes of another workspace; the figures are its own.',
      }),
    },
    ['reason', 'shared'],
  ),

  // --- Integrations --------------------------------------------------------
  IntegrationProvider: obj(
    {
      id: str({ example: 'woovi' }),
      name: str(),
      version: str(),
      credentialFields: array(
        obj(
          {
            key: str(),
            label: str(),
            secret: bool(),
            generate: bool(),
            inWebhookUrl: bool(),
            revealOnce: bool(),
            optional: bool(),
            afterUrl: bool(),
            options: array(str()),
          },
          [
            'generate',
            'inWebhookUrl',
            'revealOnce',
            'optional',
            'afterUrl',
            'options',
          ],
        ),
      ),
      webhookInstructions: obj({ pt: str(), en: str() }),
      webhookEvents: array(str()),
      supportedFlows: array(str()),
      noteTypes: array(str({ enum: ['nfse', 'nfe'] }), {
        description:
          'Notes a sale of this platform can issue. Present only where the product invoice is available (`INTEGRATIONS_NFE_ENABLED`).',
      }),
    },
    ['webhookEvents', 'noteTypes'],
  ),
  IntegrationConnection: obj(
    {
      id: uuid(),
      provider: str(),
      environment: str({ enum: ['test', 'live'] }),
      companyId: uuid(),
      state: str({
        enum: ['draft', 'active', 'paused', 'reauth_required', 'disconnected'],
      }),
      externalAccountId: nullable(str()),
      activeFrom: nullable(dateTime()),
      webhookUrl: str({
        format: 'uri',
        description: 'Paste it into the payment platform.',
      }),
      createdAt: dateTime(),
      noteType: str({
        enum: ['nfse', 'nfe'],
        description:
          'Which invoice the sales that arrive from now on issue. Present only where the product invoice is available.',
      }),
      marketplaceId: nullable(
        uuid({
          description:
            'Saved NF-e marketplace named as the intermediary of the product invoices.',
        }),
      ),
    },
    ['noteType', 'marketplaceId'],
  ),
  IntegrationConnectionCreated: {
    allOf: [
      ref('IntegrationConnection'),
      obj({
        secrets: {
          type: 'object',
          additionalProperties: str(),
          description:
            'Credentials the platform needs, shown only in this response.',
        },
      }),
    ],
  },
  IntegrationRule: obj({
    id: uuid(),
    externalProductId: nullable(
      str({ description: 'Null for the default rule (any product).' }),
    ),
    service: { type: 'object', additionalProperties: true },
    sendEmail: bool(),
    allowAnonymousCustomer: bool(),
    cancelOnRefund: bool(),
    issueAfterDays: int({
      description:
        'Days after the payment the invoice goes out (0 to 30); 0 issues at the payment.',
    }),
  }),
  IntegrationEvent: obj({
    id: uuid(),
    deliveryId: str(),
    externalType: str(),
    state: str({
      enum: [
        'received',
        'processing',
        'retry_pending',
        'processed',
        'ignored',
        'needs_attention',
        'dead',
      ],
    }),
    attempts: int(),
    lastError: nullable(str()),
    operationId: nullable(uuid()),
    createdAt: dateTime(),
  }),
  IntegrationSaleItem: obj({
    description: nullable(str()),
    quantity: int(),
  }),
  IntegrationProductSale: obj({
    items: array(
      obj({
        index: int(),
        key: nullable(str()),
        name: nullable(str()),
        externalProductId: nullable(str()),
        sku: nullable(str()),
        quantity: int(),
        unitPrice: nullable(num()),
        totalCents: nullable(int()),
        discountCents: int(),
        freightCents: int(),
        otherCents: int(),
        product: nullable({ type: 'object', additionalProperties: true }),
        source: nullable(str({ enum: ['manual', 'code'] })),
        missingFields: array(str()),
      }),
    ),
    productsCents: nullable(int()),
    discountCents: int(),
    freightCents: int(),
    otherCents: int(),
    totalCents: nullable(int()),
    paidCents: int(),
    differenceCents: nullable(int()),
    differenceAccepted: bool(),
    address: nullable({ type: 'object', additionalProperties: true }),
    partialAddress: nullable({ type: 'object', additionalProperties: true }),
  }),
  IntegrationSoldProduct: obj({
    key: str(),
    externalProductId: nullable(str()),
    sku: nullable(str()),
    name: nullable(str()),
    product: nullable(
      obj({ id: uuid(), description: str(), code: nullable(str()) }),
    ),
    source: nullable(str({ enum: ['manual', 'code'] })),
  }),
  IntegrationOperation: obj(
    {
      id: uuid(),
      connectionId: uuid(),
      provider: str({ example: 'woovi' }),
      environment: str({ enum: ['test', 'live'] }),
      operationKey: str(),
      commercialState: str({
        enum: ['pending', 'paid', 'refunded', 'disputed', 'canceled'],
      }),
      fiscalStatus: str({
        enum: ['none', 'blocked', 'needs_attention', 'submitted'],
      }),
      blockReason: nullable(
        str({
          description:
            'Why no invoice was issued, for example `no_rule`, `customer_tax_id_missing`, `quota_exceeded`.',
        }),
      ),
      amountCents: int(),
      currency: str({ example: 'BRL' }),
      customer: nullable(
        obj(
          {
            name: nullable(str()),
            email: nullable(str()),
            taxId: nullable(str()),
            taxIdMasked: bool(),
            address: obj(
              {
                street: str(),
                city: str(),
                state: str(),
                zip: str(),
                country: str(),
                municipalityCode: str(),
              },
              ['street', 'city', 'state', 'zip', 'country', 'municipalityCode'],
            ),
          },
          ['address'],
        ),
      ),
      paidAt: nullable(dateTime()),
      invoiceId: nullable(uuid()),
      invoiceScheduledFor: nullable(
        dateTime({
          description: 'When the scheduled invoice goes out, while it waits.',
        }),
      ),
      invoiceNotIssued: bool({
        description: 'The scheduled invoice was cancelled before it went out.',
      }),
      createdAt: dateTime(),
      updatedAt: dateTime(),
      noteType: str({
        enum: ['nfse', 'nfe'],
        description: 'Present on a sale that issues a product invoice.',
      }),
      items: array(ref('IntegrationSaleItem')),
    },
    ['noteType', 'items'],
  ),
  IntegrationOperationDetail: obj(
    {
      id: uuid(),
      connectionId: uuid(),
      provider: str({ example: 'woovi' }),
      environment: str({ enum: ['test', 'live'] }),
      operationKey: str(),
      commercialState: str({
        enum: ['pending', 'paid', 'refunded', 'disputed', 'canceled'],
      }),
      fiscalStatus: str({
        enum: ['none', 'blocked', 'needs_attention', 'submitted'],
      }),
      blockReason: nullable(str()),
      amountCents: int(),
      currency: str({ example: 'BRL' }),
      customer: nullable({ type: 'object', additionalProperties: true }),
      paidAt: nullable(dateTime()),
      invoiceId: nullable(uuid()),
      invoiceScheduledFor: nullable(
        dateTime({
          description: 'When the scheduled invoice goes out, while it waits.',
        }),
      ),
      invoiceNotIssued: bool({
        description: 'The scheduled invoice was cancelled before it went out.',
      }),
      createdAt: dateTime(),
      updatedAt: dateTime(),
      service: obj({
        code: nullable(str()),
        description: nullable(str()),
      }),
      lastError: nullable(
        str({
          description: 'What the last attempt said, when it was refused.',
        }),
      ),
      sendEmail: bool({
        description: 'Whether the invoice would be e-mailed to the customer.',
      }),
      remembersCustomer: bool({
        description:
          'True when the platform names a subscription or customer id that always bills the same customer: once an invoice goes out for this sale, Corvo remembers the customer for the next charges with that id.',
      }),
      noteType: str({ enum: ['nfse', 'nfe'] }),
      items: array(ref('IntegrationSaleItem')),
      product: ref('IntegrationProductSale'),
    },
    ['noteType', 'items', 'product'],
  ),
  IntegrationOperationResolved: obj({
    outcome: ref('IntegrationOperationRetry'),
    operation: ref('IntegrationOperation'),
  }),
  IntegrationOperationRetry: obj(
    {
      state: str({ enum: ['processed', 'ignored', 'needs_attention'] }),
      operationId: uuid(),
      lastError: str(),
    },
    ['operationId', 'lastError'],
  ),

  // --- Health --------------------------------------------------------------
  Health: obj({
    status: str({ enum: ['ok'] }),
    timestamp: dateTime(),
    uptime: num({ description: 'Seconds since the process started.' }),
  }),
};
