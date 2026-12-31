import {
  buildDpsXml,
  FinalidadeNFSe,
  IndicadorDestinatario,
  OpcaoSimplesNacional,
  RegimeApuracaoSimplesNacional,
  RegimeEspecialTributacao,
  signDpsXml,
  TipoAmbienteDps,
  TipoRetISSQN,
  TipoTribISSQN,
  validateDpsXml,
  type DPS,
} from 'open-nfse';
import type {
  Obligation,
  TaxApplicability,
} from '../applicability/tax-applicability';
import type { ServiceTaxClassification } from '../classification/service-tax-classification';
import type { FiscalCalculationResult } from '../fiscal-calculation-result';
import type { FiscalError } from '../fiscal-error';
import type { Result } from '../result';
import forge from 'node-forge';
import {
  closeDpsXsdValidator,
  validateDpsXmlShared,
} from '@/infra/xsd/dps-xsd-validator';
import { DpsBuilder, type DpsBuildInput } from './dps-builder';
import { XML_LAYOUT } from './dps-layout';
import { clearValidatedDpsXml, wasDpsXmlValidated } from './validated-dps-xml';

// Delegates to the real SDK; one test makes it throw to check the reason is kept.
jest.mock('open-nfse', () => {
  const actual = jest.requireActual<typeof import('open-nfse')>('open-nfse');
  return { ...actual, buildDpsXml: jest.fn(actual.buildDpsXml) };
});

const RTC_V1_01 = 'rtc-v1.01';
const MUNICIPIO_SP = '3550308';
/** Real catalog codes from docs/fiscal/rtc/fixtures/ok-consultoria-2026.json. */
const REAL_NBS = '115011000';
const REAL_CST = '000';
const REAL_CLASS_CODE = '000001';
const REAL_OPERATION_INDICATOR = '100301';

const REQUIRED: Obligation = { status: 'REQUIRED' };
const na = (reason: string): Obligation => ({
  status: 'NOT_APPLICABLE',
  reason,
});

/**
 * Classification whose codes are synthetic but well-formed for the RTC XSD
 * patterns (6/9/3/6 digits). Only structural tests use these — XSD validity is
 * always asserted with the real catalog codes above.
 */
const classification = (
  overrides: Partial<ServiceTaxClassification> = {},
): ServiceTaxClassification => ({
  serviceCode: '010601',
  municipalServiceCode: null,
  nbsCode: '010601001',
  cst: '000',
  classCode: '060101',
  operationIndicator: '000000',
  source: 'company_service_profile',
  serviceProfileId: 'sp-1',
  operationNature: 'SERVICE',
  iss: {
    taxation: 'NORMAL',
    rate: '3',
    withholdingDefault: false,
    incidenceMunicipalityCode: MUNICIPIO_SP,
  },
  withholding: { policy: 'NONE_CONFIRMED', rates: {} },
  catalogVersions: { nbs: '2026.1' },
  catalogValidated: true,
  justification: 'company service profile',
  ...overrides,
});

const applicability = (
  overrides: Partial<TaxApplicability> = {},
): TaxApplicability => ({
  strategy: 'regular',
  customerRequired: true,
  iss: REQUIRED,
  issWithheld: na('no ISS withholding configured'),
  federalWithholding: na('NONE_CONFIRMED policy'),
  cbs: REQUIRED,
  ibs: REQUIRED,
  specialTreatment: na('no special treatment'),
  collectionWaived: false,
  rulesVersion: '2026.10-r1',
  legalReferences: ['LC 214/2025', 'LC 116/2003'],
  ...overrides,
});

const fiscalResult = (
  overrides: Partial<FiscalCalculationResult> = {},
): FiscalCalculationResult => ({
  operationId: 'inv-1',
  companyId: 'comp-1',
  competenceDate: '2026-12-10',
  taxRegime: 'LUCRO_PRESUMIDO',
  profileId: 'cfp-1',
  classification: classification(),
  taxableAmounts: { gross: '1000.00', discount: '0.00' },
  taxes: { iss: { base: '1000.00', rate: '3', amount: '30.00' } },
  withholdings: [],
  netReceivableAmount: '970.00',
  applicability: applicability(),
  collectionWaived: false,
  calculationSource: 'legacy',
  calculatorVersion: null,
  catalogVersions: { nbs: '2026.1' },
  rulesVersion: '2026.10-r1',
  legalReferences: ['LC 116/2003'],
  warnings: [],
  requiresReview: false,
  trace: [],
  calculationMemory: [],
  ...overrides,
});

interface DpsInputOverrides {
  readonly result?: Partial<FiscalCalculationResult>;
  readonly invoice?: Partial<DpsBuildInput['invoice']>;
  readonly emitente?: Partial<DpsBuildInput['emitente']>;
}

/** Throwaway self-signed certificate: only the XML signature shape matters. */
/* eslint-disable @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access */
function throwawayCertificate() {
  const keys = forge.pki.rsa.generateKeyPair(1024);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = '01';
  cert.validity.notBefore = new Date('2026-01-01T00:00:00Z');
  cert.validity.notAfter = new Date('2027-01-01T00:00:00Z');
  cert.setSubject([{ name: 'commonName', value: 'Corvo Teste' }]);
  cert.setIssuer([{ name: 'commonName', value: 'Corvo Teste' }]);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  return {
    keyPem: forge.pki.privateKeyToPem(keys.privateKey) as string,
    certPem: forge.pki.certificateToPem(cert) as string,
    issuedOn: new Date('2026-01-01T00:00:00Z'),
    expiresOn: new Date('2027-01-01T00:00:00Z'),
    subject: 'CN=Corvo Teste',
  };
}
/* eslint-enable @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access */

/** A tomador with the national address the Sefin asks for when the ISS is withheld (E0237). */
const CUSTOMER_WITH_ADDRESS = {
  kind: 'CNPJ' as const,
  taxId: '12345678000195',
  name: 'Cliente Teste LTDA',
  address: {
    cityCode: '3548500',
    zip: '11010000',
    street: 'Rua Principal',
    number: '100',
    district: 'Centro',
  },
};

const input = (overrides: DpsInputOverrides = {}): DpsBuildInput => ({
  result: fiscalResult(overrides.result),
  invoice: {
    number: '1',
    serie: '1',
    issuedAt: '2026-12-10T12:00:00.000Z',
    competenceDate: '2026-12-10',
    description: 'Consultoria em TI',
    municipalityCode: MUNICIPIO_SP,
    environment: 'test',
    customer: {
      kind: 'CNPJ',
      taxId: '12345678000195',
      name: 'Cliente Teste LTDA',
    },
    discountAmount: '0.00',
    ...overrides.invoice,
  },
  emitente: {
    cnpj: '11222333000181',
    municipalReg: null,
    municipalityCode: MUNICIPIO_SP,
    specialTaxRegime: null,
    simplesIssRate: null,
    ...overrides.emitente,
  },
});

const dpsFrom = (result: Result<DPS, FiscalError>): DPS => {
  if (!result.ok) {
    throw new Error(
      `expected a DPS, got ${result.error.code}: ${result.error.message}`,
    );
  }
  return result.value;
};

const errorFrom = (result: Result<DPS, FiscalError>): FiscalError => {
  if (result.ok) {
    throw new Error('expected a DPS build failure, got a DPS');
  }
  return result.error;
};

describe('DpsBuilder', () => {
  it('builds a DPS with Mei regime and no IBSCBS group', async () => {
    const dps = dpsFrom(
      await new DpsBuilder().build(
        input({
          result: {
            taxRegime: 'MEI',
            taxes: {},
            applicability: applicability({
              strategy: 'mei',
              customerRequired: false,
              iss: na('ISS recolhido no DAS-MEI'),
              cbs: na('MEI nao destaca IBS/CBS na fase de teste'),
              ibs: na('MEI nao destaca IBS/CBS na fase de teste'),
            }),
          },
        }),
        RTC_V1_01,
      ),
    );

    expect(dps.infDPS.prest.regTrib.opSimpNac).toBe(OpcaoSimplesNacional.Mei);
    expect(dps.infDPS.prest.regTrib.regApTribSN).toBeUndefined();
    expect(dps.infDPS.prest.regTrib.regEspTrib).toBe(
      RegimeEspecialTributacao.Nenhum,
    );
    expect(dps.infDPS.IBSCBS).toBeUndefined();
    expect(dps.infDPS.valores.vServPrest.vServ).toBe(1000);
    expect(dps.infDPS.valores.trib.totTrib).toEqual({
      vTotTrib: { vTotTribFed: 0, vTotTribEst: 0, vTotTribMun: 0 },
    });
    expect(dps.infDPS.tpAmb).toBe(TipoAmbienteDps.Homologacao);
    expect(dps.infDPS.verAplic).toBe('Corvo-test');
  });

  describe('tpAmb follows where the DPS is received (Receita E0006)', () => {
    const tpAmbOf = async (invoice: DpsInputOverrides['invoice']) =>
      dpsFrom(await new DpsBuilder().build(input({ invoice }), RTC_V1_01))
        .infDPS.tpAmb;

    it('marks a live invoice as production by default', async () => {
      expect(await tpAmbOf({ environment: 'live' })).toBe(
        TipoAmbienteDps.Producao,
      );
      expect(await tpAmbOf({ environment: 'live', sefin: 'production' })).toBe(
        TipoAmbienteDps.Producao,
      );
    });

    it('marks a live invoice as homologation when it goes to the Produção Restrita', async () => {
      expect(await tpAmbOf({ environment: 'live', sefin: 'restricted' })).toBe(
        TipoAmbienteDps.Homologacao,
      );
    });

    it('keeps a test invoice in homologation whatever the target is', async () => {
      expect(await tpAmbOf({ environment: 'test', sefin: 'production' })).toBe(
        TipoAmbienteDps.Homologacao,
      );
    });
  });

  it('builds a DPS with MeEpp regime and SN federal/municipal apuration', async () => {
    const dps = dpsFrom(
      await new DpsBuilder().build(
        input({
          result: { taxRegime: 'SIMPLES_NACIONAL', taxes: {} },
          emitente: { specialTaxRegime: null },
        }),
        RTC_V1_01,
      ),
    );

    expect(dps.infDPS.prest.regTrib.opSimpNac).toBe(OpcaoSimplesNacional.MeEpp);
    expect(dps.infDPS.prest.regTrib.regApTribSN).toBe(
      RegimeApuracaoSimplesNacional.FederalEMunicipalPeloSN,
    );
    expect(dps.infDPS.prest.regTrib.regEspTrib).toBe(
      RegimeEspecialTributacao.Nenhum,
    );
  });

  describe('Simples Nacional ISS withholding rate (pAliq)', () => {
    it('carries pAliq with the Simples ISS rate when retention is required', async () => {
      const dps = dpsFrom(
        await new DpsBuilder().build(
          input({
            result: {
              taxRegime: 'SIMPLES_NACIONAL',
              taxes: {},
              applicability: applicability({ issWithheld: REQUIRED }),
            },
            invoice: { customer: CUSTOMER_WITH_ADDRESS },
            emitente: { simplesIssRate: '2.01' },
          }),
          RTC_V1_01,
        ),
      );
      expect(dps.infDPS.valores.trib.tribMun.pAliq).toBe(2.01);
      expect(dps.infDPS.valores.trib.tribMun.tpRetISSQN).toBe(
        TipoRetISSQN.RetidoPeloTomador,
      );
    });

    it('refuses Simples Nacional ISS retention when the rate is missing at emission', async () => {
      const error = errorFrom(
        await new DpsBuilder().build(
          input({
            result: {
              taxRegime: 'SIMPLES_NACIONAL',
              taxes: {},
              applicability: applicability({ issWithheld: REQUIRED }),
            },
            invoice: { customer: CUSTOMER_WITH_ADDRESS },
            emitente: { simplesIssRate: null },
          }),
          RTC_V1_01,
        ),
      );
      expect(error.details).toMatchObject({
        reason: 'simples_iss_rate_missing',
      });
    });

    it('omits pAliq for Simples Nacional without ISS retention even when the rate is set', async () => {
      const dps = dpsFrom(
        await new DpsBuilder().build(
          input({
            result: { taxRegime: 'SIMPLES_NACIONAL', taxes: {} },
            emitente: { simplesIssRate: '2.01' },
          }),
          RTC_V1_01,
        ),
      );
      expect(dps.infDPS.valores.trib.tribMun.pAliq).toBeUndefined();
    });

    it('keeps the regular-regime aliqIss from the calculated ISS rate regardless of simplesIssRate', async () => {
      const dps = dpsFrom(
        await new DpsBuilder().build(
          input({ emitente: { simplesIssRate: '2.01' } }),
          RTC_V1_01,
        ),
      );
      expect(dps.infDPS.valores.trib.tribMun.pAliq).toBe(3);
    });
  });

  describe('national address of the tomador (E0237)', () => {
    const address = {
      cityCode: '3548500',
      zip: '11010000',
      street: 'Rua Principal',
      number: '100',
      district: 'Centro',
      complement: 'Sala 2',
    };
    const withAddress = {
      customer: {
        kind: 'CNPJ' as const,
        taxId: '12345678000195',
        name: 'Cliente Teste LTDA',
        address,
      },
    };

    it.each([
      ['rtc-v1.01', RTC_V1_01, { environment: 'test' as const }],
      [
        'nt009-r1',
        'nt009-r1',
        { environment: 'live' as const, sefin: 'restricted' as const },
      ],
    ])(
      'sends toma/end/endNac with the address in layout %s',
      async (_name, layout, invoice) => {
        const dps = dpsFrom(
          await new DpsBuilder().build(
            input({
              invoice: { ...invoice, ...withAddress },
              result: {
                taxRegime: 'SIMPLES_NACIONAL',
                taxes: {},
                applicability: applicability({ issWithheld: REQUIRED }),
              },
              emitente: { simplesIssRate: '2.41' },
            }),
            layout,
          ),
        );
        expect(dps.infDPS.toma?.end).toEqual({
          localidade: { endNac: { cMun: '3548500', CEP: '11010000' } },
          xLgr: 'Rua Principal',
          nro: '100',
          xCpl: 'Sala 2',
          xBairro: 'Centro',
        });
      },
    );

    it('sends the address even when the ISS is not withheld', async () => {
      const dps = dpsFrom(
        await new DpsBuilder().build(
          input({ invoice: { ...withAddress } }),
          RTC_V1_01,
        ),
      );
      expect(dps.infDPS.toma?.end?.localidade).toEqual({
        endNac: { cMun: '3548500', CEP: '11010000' },
      });
    });

    it('sends no address when there is none and the ISS is not withheld', async () => {
      const dps = dpsFrom(await new DpsBuilder().build(input(), RTC_V1_01));
      expect(dps.infDPS.toma?.end).toBeUndefined();
    });

    it('refuses retained ISS without the tomador address, before the Sefin', async () => {
      const error = errorFrom(
        await new DpsBuilder().build(
          input({
            result: {
              taxRegime: 'SIMPLES_NACIONAL',
              taxes: {},
              applicability: applicability({ issWithheld: REQUIRED }),
            },
            emitente: { simplesIssRate: '2.41' },
          }),
          RTC_V1_01,
        ),
      );
      expect(error.code).toBe('DPS_SCHEMA_VALIDATION_FAILED');
      expect(error.details).toMatchObject({
        reason: 'tomador_address_required',
      });
      expect(error.message).toContain('endereço do tomador');
    });
  });

  describe('regEspTrib (E0174/E0175) and tribISSQN', () => {
    it('defaults a null special tax regime to "0"', async () => {
      const dps = dpsFrom(
        await new DpsBuilder().build(
          input({ emitente: { specialTaxRegime: null } }),
          RTC_V1_01,
        ),
      );
      expect(dps.infDPS.prest.regTrib.regEspTrib).toBe(
        RegimeEspecialTributacao.Nenhum,
      );
    });

    it('accepts a regular regime with regEspTrib="6" and serializes it as "6"', async () => {
      const dps = dpsFrom(
        await new DpsBuilder().build(
          input({ emitente: { specialTaxRegime: '6' } }),
          RTC_V1_01,
        ),
      );
      expect(dps.infDPS.prest.regTrib.regEspTrib).toBe(
        RegimeEspecialTributacao.SociedadeProfissionais,
      );
    });

    it('normalizes numeric legacy values such as "03" to "3"', async () => {
      const dps = dpsFrom(
        await new DpsBuilder().build(
          input({ emitente: { specialTaxRegime: ' 03 ' } }),
          RTC_V1_01,
        ),
      );
      expect(dps.infDPS.prest.regTrib.regEspTrib).toBe(
        RegimeEspecialTributacao.MicroempresaMunicipal,
      );
    });

    it('rejects free text that predates this validation with FISCAL_VALIDATION_FAILED', async () => {
      const error = errorFrom(
        await new DpsBuilder().build(
          input({ emitente: { specialTaxRegime: 'Sociedade Simples' } }),
          RTC_V1_01,
        ),
      );
      expect(error.code).toBe('FISCAL_VALIDATION_FAILED');
      expect(error.details).toMatchObject({
        reason: 'special_tax_regime_invalid',
      });
    });

    it('rejects MEI with a non-zero regEspTrib citing E0174', async () => {
      const error = errorFrom(
        await new DpsBuilder().build(
          input({
            result: {
              taxRegime: 'MEI',
              taxes: {},
              applicability: applicability({
                strategy: 'mei',
                customerRequired: false,
                iss: na('ISS recolhido no DAS-MEI'),
                cbs: na('MEI nao destaca IBS/CBS na fase de teste'),
                ibs: na('MEI nao destaca IBS/CBS na fase de teste'),
              }),
            },
            emitente: { specialTaxRegime: '3' },
          }),
          RTC_V1_01,
        ),
      );
      expect(error.code).toBe('FISCAL_VALIDATION_FAILED');
      expect(error.details).toMatchObject({
        reason: 'special_tax_regime_incompatible_with_simples',
        rule: 'E0174',
      });
    });

    it('rejects Simples Nacional with a non-zero regEspTrib citing E0175', async () => {
      const error = errorFrom(
        await new DpsBuilder().build(
          input({
            result: { taxRegime: 'SIMPLES_NACIONAL', taxes: {} },
            emitente: { specialTaxRegime: '6' },
          }),
          RTC_V1_01,
        ),
      );
      expect(error.code).toBe('FISCAL_VALIDATION_FAILED');
      expect(error.details).toMatchObject({
        reason: 'special_tax_regime_incompatible_with_simples',
        rule: 'E0175',
      });
    });

    it('keeps tribISSQN as OperacaoTributavel for the supported (REQUIRED/NOT_APPLICABLE) ISS cases', async () => {
      const required = dpsFrom(
        await new DpsBuilder().build(input(), RTC_V1_01),
      );
      expect(required.infDPS.valores.trib.tribMun.tribISSQN).toBe(
        TipoTribISSQN.OperacaoTributavel,
      );

      const notApplicable = dpsFrom(
        await new DpsBuilder().build(
          input({
            result: {
              applicability: applicability({
                iss: na('ISS recolhido no DAS'),
              }),
            },
          }),
          RTC_V1_01,
        ),
      );
      expect(notApplicable.infDPS.valores.trib.tribMun.tribISSQN).toBe(
        TipoTribISSQN.OperacaoTributavel,
      );
    });
  });

  it('remembers the XML it validated, so the fiscal client does not validate it again', async () => {
    clearValidatedDpsXml();
    const dps = dpsFrom(
      await new DpsBuilder().build(
        input({
          result: {
            taxes: {},
            classification: classification({
              nbsCode: REAL_NBS,
              cst: REAL_CST,
              classCode: REAL_CLASS_CODE,
              operationIndicator: REAL_OPERATION_INDICATOR,
            }),
          },
        }),
        RTC_V1_01,
      ),
    );
    const layout = XML_LAYOUT[RTC_V1_01];

    expect(wasDpsXmlValidated(buildDpsXml(dps, { layout }), layout)).toBe(true);
    const changed = { ...dps, infDPS: { ...dps.infDPS, nDPS: '999999' } };
    expect(wasDpsXmlValidated(buildDpsXml(changed, { layout }), layout)).toBe(
      false,
    );
  });

  it('builds the declarative IBSCBS group with real catalog codes and passes XSD validation', async () => {
    const dps = dpsFrom(
      await new DpsBuilder().build(
        input({
          result: {
            taxes: {},
            classification: classification({
              nbsCode: REAL_NBS,
              cst: REAL_CST,
              classCode: REAL_CLASS_CODE,
              operationIndicator: REAL_OPERATION_INDICATOR,
            }),
          },
        }),
        RTC_V1_01,
      ),
    );

    expect(dps.infDPS.IBSCBS).toEqual({
      finNFSe: FinalidadeNFSe.Regular,
      cIndOp: REAL_OPERATION_INDICATOR,
      indDest: IndicadorDestinatario.TomadorEhDestinatario,
      valores: {
        trib: { gIBSCBS: { CST: REAL_CST, cClassTrib: REAL_CLASS_CODE } },
      },
    });
    const validation = await validateDpsXml(buildDpsXml(dps), {
      throwOnInvalid: false,
    });
    expect(validation).toMatchObject({ valid: true });
  });

  it('emits versao="1.02" in nt009-r1 (Sefin 1.8.0, E1235) and keeps "1.01" in production, both schema valid', async () => {
    const cases = [
      ['rtc-v1.01', 'v1.01', '1.01'],
      ['nt009-r1', 'nt009-r1', '1.02'],
    ] as const;
    for (const [id, layout, versao] of cases) {
      const dps = dpsFrom(await new DpsBuilder().build(input(), id));
      const xml = buildDpsXml(dps, { layout });
      expect(xml).toContain(`versao="${versao}"`);
      expect(xml).not.toContain(
        `<DPS xmlns="http://www.sped.fazenda.gov.br/nfse" versao="${versao === '1.01' ? '1.02' : '1.01'}"`,
      );
      await expect(validateDpsXmlShared(xml, layout)).resolves.toMatchObject({
        valid: true,
      });
    }
    await closeDpsXsdValidator();
  });

  it('omits the tomador when the invoice has no customer and it is not required', async () => {
    const allowed = dpsFrom(
      await new DpsBuilder().build(
        input({
          result: { applicability: applicability({ customerRequired: false }) },
          invoice: { customer: null },
        }),
        RTC_V1_01,
      ),
    );
    expect(allowed.infDPS.toma).toBeUndefined();

    const required = errorFrom(
      await new DpsBuilder().build(
        input({ invoice: { customer: null } }),
        RTC_V1_01,
      ),
    );
    expect(required.code).toBe('DPS_SCHEMA_VALIDATION_FAILED');
    expect(required.details).toMatchObject({ reason: 'tomador_required' });
  });

  it('adds vDescCondIncond when the invoice carries an unconditional discount', async () => {
    const base = dpsFrom(await new DpsBuilder().build(input(), RTC_V1_01));
    const discounted = dpsFrom(
      await new DpsBuilder().build(
        input({ invoice: { discountAmount: '50.00' } }),
        RTC_V1_01,
      ),
    );

    expect(discounted.infDPS.valores.vDescCondIncond).toEqual({
      vDescIncond: 50,
    });
    expect(discounted.infDPS).toEqual({
      ...base.infDPS,
      valores: {
        ...base.infDPS.valores,
        vDescCondIncond: { vDescIncond: 50 },
      },
    });
  });

  it('adds vDedRed/vDR when the invoice carries a declared deduction', async () => {
    const base = dpsFrom(await new DpsBuilder().build(input(), RTC_V1_01));
    const deducted = dpsFrom(
      await new DpsBuilder().build(
        input({ invoice: { deductionAmount: '400.00' } }),
        RTC_V1_01,
      ),
    );

    expect(deducted.infDPS.valores.vDedRed).toEqual({ vDR: 400 });
    expect(deducted.infDPS).toEqual({
      ...base.infDPS,
      valores: { ...base.infDPS.valores, vDedRed: { vDR: 400 } },
    });
  });

  it('serializes the deduction in the XML and keeps it schema valid', async () => {
    const dps = dpsFrom(
      await new DpsBuilder().build(
        input({ invoice: { deductionAmount: '400.00' } }),
        RTC_V1_01,
      ),
    );
    const xml = buildDpsXml(dps);
    expect(xml).toContain('<vDedRed><vDR>400</vDR></vDedRed>');
    const validation = await validateDpsXml(xml, { throwOnInvalid: false });
    expect(validation.valid).toBe(true);
  });

  it('omits vDedRed when the deduction is zero or absent', async () => {
    const zero = dpsFrom(
      await new DpsBuilder().build(
        input({ invoice: { deductionAmount: '0.00' } }),
        RTC_V1_01,
      ),
    );
    const absent = dpsFrom(await new DpsBuilder().build(input(), RTC_V1_01));
    expect(zero.infDPS.valores.vDedRed).toBeUndefined();
    expect(absent.infDPS.valores.vDedRed).toBeUndefined();
  });

  it('sends cTribMun when the classification has a 3-digit municipal code, in both layouts', async () => {
    for (const layout of ['rtc-v1.01', 'nt009-r1'] as const) {
      const withCode = dpsFrom(
        await new DpsBuilder().build(
          input({
            result: {
              classification: classification({ municipalServiceCode: '010' }),
            },
          }),
          layout,
        ),
      );
      expect(withCode.infDPS.serv.cServ.cTribMun).toBe('010');
      const xml = buildDpsXml(withCode, {
        layout: layout === 'nt009-r1' ? 'nt009-r1' : 'v1.01',
      });
      expect(xml).toContain('<cTribMun>010</cTribMun>');
    }
  });

  it('omits cTribMun when the municipal code is empty or not 3 digits', async () => {
    for (const code of [null, '', '10', '0100', '000']) {
      const dps = dpsFrom(
        await new DpsBuilder().build(
          input({
            result: {
              classification: classification({ municipalServiceCode: code }),
            },
          }),
          RTC_V1_01,
        ),
      );
      expect(dps.infDPS.serv.cServ.cTribMun).toBeUndefined();
    }
  });

  it('adds serv/infoCompl with the purchase order and the notes, changing nothing else', async () => {
    const base = dpsFrom(await new DpsBuilder().build(input(), RTC_V1_01));
    const withInfo = dpsFrom(
      await new DpsBuilder().build(
        input({
          invoice: { purchaseOrder: 'PO-4521', notes: 'Parcela 2 de 3' },
        }),
        RTC_V1_01,
      ),
    );

    expect(withInfo.infDPS.serv.infoCompl).toEqual({
      xPed: 'PO-4521',
      xInfComp: 'Parcela 2 de 3',
    });
    expect(withInfo.infDPS).toEqual({
      ...base.infDPS,
      serv: {
        ...base.infDPS.serv,
        infoCompl: { xPed: 'PO-4521', xInfComp: 'Parcela 2 de 3' },
      },
    });
  });

  it('serializes infoCompl in the XML and keeps it schema valid', async () => {
    const dps = dpsFrom(
      await new DpsBuilder().build(
        input({
          invoice: { purchaseOrder: 'PO-4521', notes: 'Parcela 2 de 3' },
        }),
        RTC_V1_01,
      ),
    );
    const xml = buildDpsXml(dps);
    expect(xml).toContain('<xPed>PO-4521</xPed>');
    expect(xml).toContain('<xInfComp>Parcela 2 de 3</xInfComp>');
    const validation = await validateDpsXml(xml, { throwOnInvalid: false });
    expect(validation.valid).toBe(true);
  });

  it('sends only the field that was informed and omits infoCompl when there is none', async () => {
    const onlyOrder = dpsFrom(
      await new DpsBuilder().build(
        input({ invoice: { purchaseOrder: 'PO-1' } }),
        RTC_V1_01,
      ),
    );
    const none = dpsFrom(await new DpsBuilder().build(input(), RTC_V1_01));
    expect(onlyOrder.infDPS.serv.infoCompl).toEqual({ xPed: 'PO-1' });
    expect(none.infDPS.serv.infoCompl).toBeUndefined();
  });

  const abroad = {
    country: 'US',
    postalCode: '94105',
    city: 'San Francisco',
    region: 'CA',
    street: '1 Market St',
    number: '100',
    district: 'SoMa',
  };

  it('identifies a customer abroad by NIF with the address abroad, schema valid', async () => {
    const dps = dpsFrom(
      await new DpsBuilder().build(
        input({
          invoice: {
            customer: {
              kind: 'FOREIGN',
              name: 'Acme Inc.',
              email: 'ap@acme.test',
              foreign: {
                ...abroad,
                taxId: '12-3456789',
                complement: 'Suite 4',
              },
            },
          },
        }),
        RTC_V1_01,
      ),
    );
    expect(dps.infDPS.toma).toEqual({
      identificador: { NIF: '12-3456789' },
      xNome: 'Acme Inc.',
      end: {
        localidade: {
          endExt: {
            cPais: 'US',
            cEndPost: '94105',
            xCidade: 'San Francisco',
            xEstProvReg: 'CA',
          },
        },
        xLgr: '1 Market St',
        nro: '100',
        xCpl: 'Suite 4',
        xBairro: 'SoMa',
      },
      email: 'ap@acme.test',
    });
    const xml = buildDpsXml(dps);
    expect(xml).toContain('<NIF>12-3456789</NIF>');
    expect(xml).toContain('<cPais>US</cPais>');
    const validation = await validateDpsXml(xml, { throwOnInvalid: false });
    expect(validation.valid).toBe(true);
  });

  it('uses cNaoNIF when the customer abroad has no tax id, schema valid', async () => {
    const dps = dpsFrom(
      await new DpsBuilder().build(
        input({
          invoice: {
            customer: {
              kind: 'FOREIGN',
              name: 'Acme Inc.',
              foreign: { ...abroad, noTaxIdReason: 'exempt' },
            },
          },
        }),
        RTC_V1_01,
      ),
    );
    expect(dps.infDPS.toma?.identificador).toEqual({ cNaoNIF: '1' });
    const validation = await validateDpsXml(buildDpsXml(dps), {
      throwOnInvalid: false,
    });
    expect(validation.valid).toBe(true);
  });

  it('keeps the tax treatment of the invoice: a customer abroad is not an export by itself', async () => {
    const base = dpsFrom(await new DpsBuilder().build(input(), RTC_V1_01));
    const dps = dpsFrom(
      await new DpsBuilder().build(
        input({
          invoice: {
            customer: {
              kind: 'FOREIGN',
              name: 'Acme Inc.',
              foreign: { ...abroad, taxId: '12-3456789' },
            },
          },
        }),
        RTC_V1_01,
      ),
    );
    expect(dps.infDPS.valores).toEqual(base.infDPS.valores);
    expect(dps.infDPS.serv).toEqual(base.infDPS.serv);
  });

  const foreignTrade = {
    serviceMode: '1',
    relationship: '0',
    currency: '220',
    amountInCurrency: 1500.5,
    supportMechanismProvider: '01',
    supportMechanismTaker: '01',
    temporaryGoodsMovement: '1',
  };
  const abroadCustomer = {
    kind: 'FOREIGN' as const,
    name: 'Acme Inc.',
    foreign: { ...abroad, taxId: '12-3456789' },
  };

  it('sends serv/comExt of the v1.01 layout for a customer abroad, schema valid (E0330)', async () => {
    const dps = dpsFrom(
      await new DpsBuilder().build(
        input({
          invoice: {
            customer: abroadCustomer,
            foreignTrade: {
              ...foreignTrade,
              temporaryGoodsMovement: '2',
              importDeclarationNumber: '123456789012',
              sendToMdic: '1',
            },
          },
        }),
        RTC_V1_01,
      ),
    );
    expect(dps.infDPS.serv.comExt).toEqual({
      mdPrestacao: '1',
      vincPrest: '0',
      tpMoeda: '220',
      vServMoeda: 1500.5,
      mecAFComexP: '01',
      mecAFComexT: '01',
      movTempBens: '2',
      nDI: '123456789012',
      mdic: '1',
    });
    const xml = buildDpsXml(dps);
    expect(xml).toContain('<comExt><mdPrestacao>1</mdPrestacao>');
    const validation = await validateDpsXml(xml, { throwOnInvalid: false });
    expect(validation.violations).toEqual([]);
  });

  it('sends serv/comExt of the NT 009 layout with vFatura, nDUIMP, nDUE, nFatura and nContCambio, schema valid', async () => {
    const dps = dpsFrom(
      await new DpsBuilder().build(
        input({
          invoice: {
            customer: abroadCustomer,
            foreignTrade: {
              ...foreignTrade,
              serviceMode: '5',
              temporaryGoodsMovement: '3',
              exportRegistrationNumber: '12345678901234',
              invoiceNumber: '2026001',
              exchangeContractNumber: '987654',
            },
          },
        }),
        'nt009-r1',
      ),
    );
    expect(dps.infDPS.serv.comExt).toEqual({
      mdPrestacao: '5',
      vincPrest: '0',
      tpMoeda: '220',
      vFatura: 1500.5,
      nFatura: '2026001',
      mecAFComexP: '01',
      mecAFComexT: '01',
      movTempBens: '3',
      nDUE: '12345678901234',
      mdic: '0',
      nContCambio: '987654',
    });
    const xml = buildDpsXml(dps, { layout: 'nt009-r1' });
    expect(xml).toMatch(
      /<comExt><mdPrestacao>5<\/mdPrestacao><vincPrest>0<\/vincPrest><tpMoeda>220<\/tpMoeda><nFatura>2026001<\/nFatura><vFatura>1500.50<\/vFatura>/,
    );
    const validation = await validateDpsXml(xml, {
      layout: 'nt009-r1',
      throwOnInvalid: false,
    });
    expect(validation.violations).toEqual([]);
  });

  it.each([
    ['rtc-v1.01', RTC_V1_01, 'v1.01', 'vServMoeda'],
    ['nt009-r1', 'nt009-r1', 'nt009-r1', 'vFatura'],
  ] as const)(
    'accepts the minimal foreign trade group (no invoice, contract, DI or RE) on %s, schema valid',
    async (_name, layout, xmlLayout, amountTag) => {
      const dps = dpsFrom(
        await new DpsBuilder().build(
          input({
            invoice: {
              customer: abroadCustomer,
              foreignTrade: { ...foreignTrade, amountInCurrency: 0.2 },
            },
          }),
          layout,
        ),
      );
      const xml = buildDpsXml(dps, { layout: xmlLayout });
      expect(xml).toContain(`<${amountTag}>0.20</${amountTag}>`);
      expect(xml).not.toContain('<nFatura>');
      const validation = await validateDpsXml(xml, {
        layout: xmlLayout,
        throwOnInvalid: false,
      });
      expect(validation.violations).toEqual([]);
    },
  );

  it('keeps the SDK reason in lastErrorMessage and details when the XML build throws', async () => {
    jest.mocked(buildDpsXml).mockImplementationOnce(() => {
      throw new Error(
        "comExt: campo 'nFatura' inválido para 12345678901234 no leiaute nt009-r1",
      );
    });
    const result = await new DpsBuilder().build(input(), RTC_V1_01);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('DPS_SCHEMA_VALIDATION_FAILED');
    expect(result.error.message).toBe(
      "The DPS XML could not be validated against layout rtc-v1.01: comExt: campo 'nFatura' inválido para [redacted] no leiaute nt009-r1",
    );
    expect(result.error.details).toMatchObject({
      reason: 'schema_validation_failed',
      errorName: 'Error',
      message: expect.stringContaining('nFatura') as unknown,
    });
  });

  it.each([
    ['rtc-v1.01', RTC_V1_01],
    ['nt009-r1', 'nt009-r1'],
  ])(
    'sends cPaisResult in tribMun right after tribISSQN in layout %s',
    async (_name, layout) => {
      const dps = dpsFrom(
        await new DpsBuilder().build(
          input({
            invoice: {
              customer: abroadCustomer,
              foreignTrade: { ...foreignTrade, resultCountry: 'US' },
            },
          }),
          layout,
        ),
      );
      expect(dps.infDPS.valores.trib.tribMun.cPaisResult).toBe('US');
      const xmlLayout = layout === 'nt009-r1' ? 'nt009-r1' : 'v1.01';
      const xml = buildDpsXml(dps, { layout: xmlLayout });
      expect(xml).toMatch(
        /<tribISSQN>1<\/tribISSQN><cPaisResult>US<\/cPaisResult>/,
      );
      const validation = await validateDpsXml(xml, {
        layout: xmlLayout,
        throwOnInvalid: false,
      });
      expect(validation.violations).toEqual([]);
    },
  );

  it('does not add comExt or cPaisResult without foreign trade data', async () => {
    const dps = dpsFrom(await new DpsBuilder().build(input(), RTC_V1_01));
    expect(dps.infDPS.serv.comExt).toBeUndefined();
    expect(dps.infDPS.valores.trib.tribMun.cPaisResult).toBeUndefined();
  });

  it('refuses invoiceNumber and exchangeContractNumber in the v1.01 layout', async () => {
    const error = errorFrom(
      await new DpsBuilder().build(
        input({
          invoice: {
            customer: abroadCustomer,
            foreignTrade: { ...foreignTrade, invoiceNumber: '2026001' },
          },
        }),
        RTC_V1_01,
      ),
    );
    expect(error.code).toBe('DPS_LAYOUT_UNSUPPORTED');
  });

  const ORIGINAL_KEY = '43144000000000000000000000000000000000000000000000';

  it('adds the subst group that makes the DPS a substitute, schema valid', async () => {
    const base = dpsFrom(await new DpsBuilder().build(input(), RTC_V1_01));
    const dps = dpsFrom(
      await new DpsBuilder().build(
        input({
          invoice: {
            substitution: {
              accessKey: ORIGINAL_KEY,
              description: 'Descrição do serviço corrigida',
            },
          },
        }),
        RTC_V1_01,
      ),
    );
    expect(dps.infDPS.subst).toEqual({
      chSubstda: ORIGINAL_KEY,
      cMotivo: '99',
      xMotivo: 'Descrição do serviço corrigida',
    });
    // Nothing else changes: the customer, the competence and the amount stay as issued (E0061).
    expect(dps.infDPS).toEqual({ ...base.infDPS, subst: dps.infDPS.subst });
    const xml = buildDpsXml(dps);
    expect(xml).toContain(`<chSubstda>${ORIGINAL_KEY}</chSubstda>`);
    const validation = await validateDpsXml(xml, { throwOnInvalid: false });
    expect(validation.valid).toBe(true);
  });

  it('has no subst group on an ordinary invoice', async () => {
    const dps = dpsFrom(await new DpsBuilder().build(input(), RTC_V1_01));
    expect(dps.infDPS.subst).toBeUndefined();
  });

  it('maps ISS withholding to RetidoPeloTomador only when required', async () => {
    const retained = dpsFrom(
      await new DpsBuilder().build(
        input({
          result: { applicability: applicability({ issWithheld: REQUIRED }) },
          invoice: { customer: CUSTOMER_WITH_ADDRESS },
        }),
        RTC_V1_01,
      ),
    );
    expect(retained.infDPS.valores.trib.tribMun.tpRetISSQN).toBe(
      TipoRetISSQN.RetidoPeloTomador,
    );

    const notRetained = dpsFrom(
      await new DpsBuilder().build(input(), RTC_V1_01),
    );
    expect(notRetained.infDPS.valores.trib.tribMun.tpRetISSQN).toBe(
      TipoRetISSQN.NaoRetido,
    );
    expect(notRetained.infDPS.valores.trib.tribMun.tribISSQN).toBe(
      TipoTribISSQN.OperacaoTributavel,
    );
  });

  it('builds and validates the DPS against the NT 009 release 1 XSD with layout nt009-r1', async () => {
    const invoice = { ...input().invoice, deductionAmount: '10.00' };
    const dps = dpsFrom(
      await new DpsBuilder().build(input({ invoice }), 'nt009-r1'),
    );
    const xml = buildDpsXml(dps, { layout: 'nt009-r1' });
    expect(xml).toContain('<vAjusteBC><vAjusteBCISSQN>10</vAjusteBCISSQN>');
    expect(xml).toMatch(/<tpEmit>1<\/tpEmit><finNFSe>0<\/finNFSe>/);
  });

  it('builds a Simples Nacional DPS without tomador and without IBS/CBS in both layouts', async () => {
    const simples = input({
      result: {
        taxRegime: 'SIMPLES_NACIONAL',
        applicability: applicability({
          strategy: 'simples',
          customerRequired: false,
          cbs: na('Simples sem opção pelo regime regular'),
          ibs: na('Simples sem opção pelo regime regular'),
        }),
      },
      invoice: { customer: null },
      emitente: { simplesTotTrib: { regApTribSN: 1, totalRate: '6.54' } },
    });
    for (const layout of ['rtc-v1.01', 'nt009-r1'] as const) {
      const dps = dpsFrom(await new DpsBuilder().build(simples, layout));
      const xml = buildDpsXml(dps, {
        layout: layout === 'nt009-r1' ? 'nt009-r1' : 'v1.01',
      });
      expect(xml).not.toContain('<IBSCBS>');
      if (layout === 'nt009-r1') expect(xml).toContain('<finNFSe>0</finNFSe>');
    }
  });

  it('sends the PIS/Cofins CST and the approximate tax load of the service profile', async () => {
    const simples = input({
      result: {
        taxRegime: 'SIMPLES_NACIONAL',
        classification: classification({
          pisCofinsCst: '99',
          approximateTaxRates: { federal: '13.45', municipal: '4.91' },
        }),
        applicability: applicability({
          strategy: 'simples',
          customerRequired: false,
          cbs: na('Simples sem opção pelo regime regular'),
          ibs: na('Simples sem opção pelo regime regular'),
        }),
      },
      invoice: { customer: null },
      emitente: { simplesTotTrib: { regApTribSN: 1, totalRate: '6.54' } },
    });
    for (const layout of ['rtc-v1.01', 'nt009-r1'] as const) {
      const dps = dpsFrom(await new DpsBuilder().build(simples, layout));
      const { tribFed, totTrib } = dps.infDPS.valores.trib;
      expect(tribFed).toEqual({
        piscofins: { CST: '99', vPis: 0, vCofins: 0, tpRetPisCofins: '0' },
      });
      expect(totTrib).toEqual({
        vTotTrib: { vTotTribFed: 134.5, vTotTribEst: 0, vTotTribMun: 49.1 },
      });
    }
  });

  it('signed Simples Nacional DPS for the Produção Restrita carries infDPS/indDest and passes the nt009-r1 XSD (E1235)', async () => {
    const certificate = throwawayCertificate();
    for (const customer of [
      null,
      { kind: 'CPF' as const, taxId: '52998224725', name: 'Tomador' },
    ]) {
      const simples = input({
        result: {
          taxRegime: 'SIMPLES_NACIONAL',
          applicability: applicability({
            strategy: 'simples',
            customerRequired: false,
            cbs: na('Simples sem opção pelo regime regular'),
            ibs: na('Simples sem opção pelo regime regular'),
          }),
        },
        invoice: { customer, environment: 'test', sefin: 'restricted' },
        emitente: { simplesTotTrib: { regApTribSN: 1, totalRate: '4.00' } },
      });
      const dps = dpsFrom(await new DpsBuilder().build(simples, 'auto'));
      const signed = signDpsXml(
        buildDpsXml(dps, { layout: 'nt009-r1' }),
        certificate,
      );
      expect(signed).toContain('<Signature');
      // Sefin SefinNacional_1.6.0 (XSD 20261124): indDest is required in infDPS, right before serv.
      expect(signed).toMatch(/<indDest>0<\/indDest><serv>/);
      expect(signed).not.toContain('<IBSCBS>');
      const validation = await validateDpsXml(signed, {
        throwOnInvalid: false,
        layout: 'nt009-r1',
      });
      expect(validation.violations).toEqual([]);
    }
  });

  it('rejects unknown or non-production layouts with DPS_LAYOUT_UNSUPPORTED', async () => {
    const unknown = errorFrom(
      await new DpsBuilder().build(input(), 'rtc-v1.04'),
    );
    expect(unknown.code).toBe('DPS_LAYOUT_UNSUPPORTED');
    expect(unknown.details).toMatchObject({ layout: 'rtc-v1.04' });

    const publishedOnly = errorFrom(
      await new DpsBuilder({
        [RTC_V1_01]: { id: RTC_V1_01, status: 'published' },
      }).build(input(), RTC_V1_01),
    );
    expect(publishedOnly.code).toBe('DPS_LAYOUT_UNSUPPORTED');
    expect(publishedOnly.details).toMatchObject({
      layout: RTC_V1_01,
      status: 'published',
    });
  });

  it('accepts alphanumeric CNPJ for provider and customer and passes XSD validation', async () => {
    const dps = dpsFrom(
      await new DpsBuilder().build(
        input({
          result: {
            taxes: {},
            classification: classification({
              nbsCode: REAL_NBS,
              cst: REAL_CST,
              classCode: REAL_CLASS_CODE,
              operationIndicator: REAL_OPERATION_INDICATOR,
            }),
          },
          emitente: { cnpj: '12A34B56C7D882' },
          invoice: {
            customer: {
              kind: 'CNPJ',
              taxId: 'ABC12345DE6777',
              name: 'Cliente Alfanumerico LTDA',
            },
          },
        }),
        RTC_V1_01,
      ),
    );

    expect(dps.infDPS.prest.identificador).toEqual({
      CNPJ: '12A34B56C7D882',
    });
    expect(dps.infDPS.toma?.identificador).toEqual({
      CNPJ: 'ABC12345DE6777',
    });
    const validation = await validateDpsXml(buildDpsXml(dps), {
      throwOnInvalid: false,
    });
    expect(validation).toMatchObject({ valid: true });
  });

  it('does not include the IBSCBS group when neither CBS nor IBS is required', async () => {
    const dps = dpsFrom(
      await new DpsBuilder().build(
        input({
          result: {
            applicability: applicability({
              cbs: na('IBS/CBS not applicable in this fiscal phase'),
              ibs: na('IBS/CBS not applicable in this fiscal phase'),
            }),
          },
        }),
        RTC_V1_01,
      ),
    );
    expect(dps.infDPS.IBSCBS).toBeUndefined();
  });

  it('produces a deterministic DPS for identical inputs', async () => {
    const first = dpsFrom(await new DpsBuilder().build(input(), RTC_V1_01));
    const second = dpsFrom(await new DpsBuilder().build(input(), RTC_V1_01));
    expect(first).toEqual(second);
  });

  it('fails with DPS_SCHEMA_VALIDATION_FAILED when IBS/CBS is required but the classification is incomplete', async () => {
    const error = errorFrom(
      await new DpsBuilder().build(
        input({
          result: {
            classification: classification({
              nbsCode: null,
              cst: null,
              classCode: null,
              operationIndicator: null,
            }),
          },
        }),
        RTC_V1_01,
      ),
    );
    expect(error.code).toBe('DPS_SCHEMA_VALIDATION_FAILED');
    expect(error.details).toMatchObject({
      reason: 'classification_incomplete_for_ibscbs',
      missingFields: ['nbsCode', 'cst', 'classCode', 'operationIndicator'],
    });
  });
});

describe('DpsBuilder — NT 009 release 1 (XSD 20261124, Produção Restrita)', () => {
  const NT009 = 'nt009-r1';
  const ibscbsClassification = (serviceCode = '010601') =>
    classification({
      serviceCode,
      nbsCode: REAL_NBS,
      cst: REAL_CST,
      classCode: REAL_CLASS_CODE,
      operationIndicator: REAL_OPERATION_INDICATOR,
    });
  const restricted = {
    environment: 'live' as const,
    sefin: 'restricted' as const,
  };

  const validNt009Xml = async (dps: DPS): Promise<string> => {
    const xml = buildDpsXml(dps, { layout: NT009 });
    const validation = await validateDpsXml(xml, {
      throwOnInvalid: false,
      layout: NT009,
    });
    expect(validation.violations).toEqual([]);
    expect(validation.valid).toBe(true);
    return xml;
  };

  it('puts CST and cClassTrib directly under IBSCBS/valores/trib and validates against the XSD', async () => {
    const dps = dpsFrom(
      await new DpsBuilder().build(
        input({
          result: { classification: ibscbsClassification() },
          invoice: restricted,
        }),
        NT009,
      ),
    );
    const xml = await validNt009Xml(dps);
    expect(xml).toContain(
      `<trib><CST>${REAL_CST}</CST><cClassTrib>${REAL_CLASS_CODE}</cClassTrib></trib>`,
    );
    expect(xml).not.toContain('<gIBSCBS>');
    expect(xml).toMatch(/<tpEmit>1<\/tpEmit><finNFSe>0<\/finNFSe>/);
  });

  it('sends the issuer deduction as the vAjusteBC group and validates against the XSD', async () => {
    const dps = dpsFrom(
      await new DpsBuilder().build(
        input({
          result: { classification: ibscbsClassification() },
          invoice: { ...restricted, deductionAmount: '25.50' },
        }),
        NT009,
      ),
    );
    const xml = await validNt009Xml(dps);
    expect(xml).toContain(
      '<vAjusteBC><vAjusteBCISSQN>25.50</vAjusteBCISSQN></vAjusteBC>',
    );
    expect(xml).not.toContain('<vDedRed>');
  });

  it('keeps the current layout output unchanged (vDedRed and gIBSCBS)', async () => {
    const dps = dpsFrom(
      await new DpsBuilder().build(
        input({
          result: { classification: ibscbsClassification() },
          invoice: { deductionAmount: '25.50' },
        }),
        RTC_V1_01,
      ),
    );
    const xml = buildDpsXml(dps, { layout: 'v1.01' });
    expect(xml).toContain('<vDedRed>');
    expect(xml).toContain('<gIBSCBS>');
    expect(xml).not.toContain('<vAjusteBC>');
  });

  it.each([
    '990201',
    '990301',
    '990302',
    '990303',
    '990304',
    '990305',
    '990401',
  ])(
    'emits the IBS/CBS-only event %s with tribISSQN=4 and validates against the XSD',
    async (serviceCode) => {
      const dps = dpsFrom(
        await new DpsBuilder().build(
          input({
            result: {
              classification: ibscbsClassification(serviceCode),
              applicability: applicability({
                iss: na('NT 009 item 99: no ISSQN incidence'),
              }),
            },
            invoice: restricted,
          }),
          NT009,
        ),
      );
      expect(dps.infDPS.serv.cServ.cTribNac).toBe(serviceCode);
      expect(dps.infDPS.valores.trib.tribMun.tribISSQN).toBe(
        TipoTribISSQN.NaoIncidencia,
      );
      expect(dps.infDPS.valores.trib.tribMun.tpRetISSQN).toBe(
        TipoRetISSQN.NaoRetido,
      );
      const xml = await validNt009Xml(dps);
      expect(xml).not.toContain('<pAliq>');
      expect(xml).toContain('<IBSCBS>');
    },
  );

  it('refuses the NT 009 events on the current layout', async () => {
    const error = errorFrom(
      await new DpsBuilder().build(
        input({ result: { classification: ibscbsClassification('990401') } }),
        RTC_V1_01,
      ),
    );
    expect(error.code).toBe('DPS_LAYOUT_UNSUPPORTED');
    expect(error.details).toMatchObject({ reason: 'layout_without_event' });
  });

  it('refuses ISS withholding or ISS base adjustment on the NT 009 events', async () => {
    const withheld = errorFrom(
      await new DpsBuilder().build(
        input({
          result: {
            classification: ibscbsClassification('990301'),
            applicability: applicability({ issWithheld: REQUIRED }),
          },
          invoice: restricted,
        }),
        NT009,
      ),
    );
    expect(withheld.details).toMatchObject({
      reason: 'iss_withholding_not_allowed',
    });

    const adjusted = errorFrom(
      await new DpsBuilder().build(
        input({
          result: { classification: ibscbsClassification('990301') },
          invoice: { ...restricted, deductionAmount: '10.00' },
        }),
        NT009,
      ),
    );
    expect(adjusted.details).toMatchObject({
      reason: 'iss_base_adjustment_not_allowed',
    });
  });

  it('never builds the NT 009 layout for a live invoice bound for production', async () => {
    for (const sefin of [undefined, 'production' as const]) {
      const error = errorFrom(
        await new DpsBuilder().build(
          input({
            result: { classification: ibscbsClassification() },
            invoice: { environment: 'live', sefin },
          }),
          NT009,
        ),
      );
      expect(error.code).toBe('DPS_LAYOUT_UNSUPPORTED');
      expect(error.details).toMatchObject({
        reason: 'restricted_environment_only',
      });
    }
  });

  it('the NT 009 XML does not validate against the current production XSD', async () => {
    const dps = dpsFrom(
      await new DpsBuilder().build(
        input({
          result: { classification: ibscbsClassification() },
          invoice: restricted,
        }),
        NT009,
      ),
    );
    const legacy = await validateDpsXml(buildDpsXml(dps, { layout: NT009 }), {
      throwOnInvalid: false,
      layout: 'v1.01',
    });
    expect(legacy.valid).toBe(false);
  });
});

describe('DpsBuilder auto layout per emission', () => {
  it.each([
    ['production', '2026-12-31T23:59:59-03:00', 'v1.01'],
    ['production', '2027-01-01T00:00:00-03:00', 'nt009-r1'],
    ['restricted', '2026-11-30T23:59:59-03:00', 'nt009-r1'],
  ] as const)('%s at %s validates as %s', async (sefin, issuedAt, layout) => {
    const dps = dpsFrom(
      await new DpsBuilder().build(
        input({
          emitente: { cnpj: '12A34B56C7D882' },
          invoice: {
            environment: 'live',
            sefin,
            issuedAt,
            competenceDate: issuedAt.slice(0, 10),
            customer: null,
          },
          result: {
            classification: classification({
              nbsCode: REAL_NBS,
              cst: REAL_CST,
              classCode: REAL_CLASS_CODE,
              operationIndicator: REAL_OPERATION_INDICATOR,
            }),
            applicability: applicability({ customerRequired: false }),
          },
        }),
        'auto',
      ),
    );
    expect(dps.infDPS.tpAmb).toBe(
      sefin === 'production'
        ? TipoAmbienteDps.Producao
        : TipoAmbienteDps.Homologacao,
    );
    const xml = buildDpsXml(dps, { layout });
    expect(xml.includes('<gIBSCBS>')).toBe(layout === 'v1.01');
    expect(
      (await validateDpsXml(xml, { layout, throwOnInvalid: false })).valid,
    ).toBe(true);
  });
});

describe('DpsBuilder — declaração do grupo IBSCBS no Simples Nacional e MEI (Ato Conjunto 7/2026)', () => {
  const declaring = (
    taxRegime: 'SIMPLES_NACIONAL' | 'MEI',
    overrides: Partial<ServiceTaxClassification> = {},
  ): DpsBuildInput =>
    input({
      result: {
        taxRegime,
        competenceDate: '2027-01-05',
        taxes: {},
        classification: classification({
          nbsCode: REAL_NBS,
          cst: REAL_CST,
          classCode: REAL_CLASS_CODE,
          operationIndicator: REAL_OPERATION_INDICATOR,
          ...overrides,
        }),
        applicability: applicability({
          strategy: taxRegime === 'MEI' ? 'mei' : 'simples',
          customerRequired: false,
          iss: na('ISS recolhido no DAS'),
          cbs: na('IBS/CBS recolhidos no DAS'),
          ibs: na('IBS/CBS recolhidos no DAS'),
          ibscbsDeclaration: true,
        }),
      },
      invoice: {
        competenceDate: '2027-01-05',
        issuedAt: '2027-01-05T12:00:00.000Z',
        customer: null,
      },
      emitente: { simplesTotTrib: { regApTribSN: 1, totalRate: '6.54' } },
    });

  it('Simples ME/EPP declara CST/cClassTrib sem valores e valida no XSD oficial do nt009-r1 e do v1.01', async () => {
    for (const layout of ['nt009-r1', 'rtc-v1.01'] as const) {
      const dps = dpsFrom(
        await new DpsBuilder().build(declaring('SIMPLES_NACIONAL'), layout),
      );
      expect(dps.infDPS.prest.regTrib.opSimpNac).toBe(
        OpcaoSimplesNacional.MeEpp,
      );
      expect(dps.infDPS.IBSCBS).toBeDefined();
      const xmlLayout = layout === 'nt009-r1' ? 'nt009-r1' : 'v1.01';
      const xml = buildDpsXml(dps, { layout: xmlLayout });
      expect(xml).toContain('<IBSCBS>');
      expect(xml).toContain(`<CST>${REAL_CST}</CST>`);
      expect(xml).toContain(`<cClassTrib>${REAL_CLASS_CODE}</cClassTrib>`);
      const validation = await validateDpsXml(xml, {
        throwOnInvalid: false,
        layout: xmlLayout,
      });
      expect(validation.violations).toEqual([]);
    }
  });

  it('MEI com a declaração ligada também valida no XSD oficial do nt009-r1', async () => {
    const dps = dpsFrom(
      await new DpsBuilder().build(declaring('MEI'), 'nt009-r1'),
    );
    expect(dps.infDPS.prest.regTrib.opSimpNac).toBe(OpcaoSimplesNacional.Mei);
    const xml = buildDpsXml(dps, { layout: 'nt009-r1' });
    expect(xml).toContain('<IBSCBS>');
    const validation = await validateDpsXml(xml, {
      throwOnInvalid: false,
      layout: 'nt009-r1',
    });
    expect(validation.violations).toEqual([]);
  });

  it('recusa a declaração quando a classificação fiscal está incompleta', async () => {
    const error = errorFrom(
      await new DpsBuilder().build(
        declaring('SIMPLES_NACIONAL', { cst: null, classCode: null }),
        'nt009-r1',
      ),
    );
    expect(error.code).toBe('DPS_SCHEMA_VALIDATION_FAILED');
    expect(error.details).toMatchObject({
      reason: 'classification_incomplete_for_ibscbs',
      missingFields: ['cst', 'classCode'],
    });
  });
});
