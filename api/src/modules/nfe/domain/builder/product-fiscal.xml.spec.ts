import { XMLParser } from 'fast-xml-parser';
import { XmllintSchemaValidator } from '@/infra/external/nfe/sefaz/schema-validator';
import { withStructuralSignature } from '@/infra/external/nfe/sefaz/xml-signer';
import { buildNfceDraft } from '@/modules/nfce/domain/nfce-draft';
import { toDanfceView } from '@/modules/nfce/infra/danfce/danfce-view';
import { ProductFiscalService } from '../../application/fiscal/product-fiscal.service';
import { toDanfeView } from '../../infra/danfe/danfe-view';
import { buildDraft, type NfeDraft } from '../nfe-draft';
import type { NfeInput, NfeItemInput } from '../nfe-input';
import { SETTINGS, issuerFixture } from '../../testing/draft-fixture';
import { fixtureIbptTable } from '../../testing/ibpt-fixture';
import { NfeXmlBuilder } from './nfe-xml-builder';
import { NFCE_ANONIMA, SIMPLES_102 } from './__fixtures__/inputs';

const schema = new XmllintSchemaValidator();
const service = new ProductFiscalService(fixtureIbptTable());

const withItem = (patch: Partial<NfeItemInput>) => ({
  ...SIMPLES_102,
  items: [{ ...SIMPLES_102.items[0], ...patch }],
});

async function nfeDraft(input: NfeInput, pCredSN: string | null = null) {
  const built = buildDraft(input, issuerFixture(), SETTINGS, 'test');
  return (await service.enrich(built, input.items, { pCredSN })).draft;
}

const xmlOf = (draft: NfeDraft) => {
  const builder = NfeXmlBuilder.for(draft)
    .withNumber(1, 10)
    .withCnf('12345678')
    .withIssuedAt('2026-11-26T10:00:00-03:00')
    .withVerProc('Corvo 0.0.1');
  return (
    draft.model === 65
      ? builder.withSupplement({
          qrCodeBase: 'https://www.homologacao.nfce.fazenda.sp.gov.br/qrcode',
          urlChave: 'https://www.homologacao.nfce.fazenda.sp.gov.br/consulta',
        })
      : builder
  ).build();
};

const valid = async (built: ReturnType<typeof xmlOf>) =>
  schema.validate(
    withStructuralSignature(built.xml, built.referenceTag),
    'nfe',
  );

const parse = (xml: string) =>
  new XMLParser({ parseTagValue: false }).parse(xml) as {
    NFe: {
      infNFe: {
        det: { imposto: Record<string, Record<string, string> | string> };
        total: { ICMSTot: Record<string, string> };
        infAdic?: { infCpl: string };
      };
    };
  };

describe('NF-e XML with the product fiscal engine', () => {
  it('CSOSN 102 + IBPT: vTotTrib on the item and in ICMSTot, the Lei 12.741 line in infCpl, valid XSD', async () => {
    const built = xmlOf(await nfeDraft(SIMPLES_102));
    const { infNFe } = parse(built.xml).NFe;
    // 2 x 10.00 = 20.00: federal 2.00 + state 3.60 = 5.60 (28.00%).
    expect(infNFe.det.imposto.vTotTrib).toBe('5.60');
    expect(infNFe.total.ICMSTot.vTotTrib).toBe('5.60');
    expect(infNFe.infAdic?.infCpl).toBe(
      'Val Aprox Tributos R$ 5,60 (28,00%) Fonte: IBPT',
    );
    expect(built.xml).toContain('<vNF>20.00</vNF><vTotTrib>5.60</vTotTrib>');
    expect(await valid(built)).toEqual({ ok: true });
  });

  it('keeps the text of the customer and adds the line after it, without repeating it', async () => {
    const draft = await nfeDraft({
      ...SIMPLES_102,
      additionalInfo: 'Pedido 77',
    });
    expect(parse(xmlOf(draft).xml).NFe.infNFe.infAdic?.infCpl).toBe(
      'Pedido 77 Val Aprox Tributos R$ 5,60 (28,00%) Fonte: IBPT',
    );
    const own = await nfeDraft({
      ...SIMPLES_102,
      additionalInfo: 'Val Aprox Tributos R$ 1,00 (5%) Fonte: IBPT',
    });
    expect(parse(xmlOf(own).xml).NFe.infNFe.infAdic?.infCpl).toBe(
      'Val Aprox Tributos R$ 1,00 (5%) Fonte: IBPT',
    );
  });

  it('an NCM that is not in the table: no vTotTrib anywhere, no line, still valid', async () => {
    const built = xmlOf(await nfeDraft(withItem({ ncm: '99999999' })));
    expect(built.xml).not.toContain('vTotTrib');
    expect(built.xml).not.toContain('infAdic');
    expect(await valid(built)).toEqual({ ok: true });
  });

  it('a vTotTrib sent by the customer wins and is printed without a source', async () => {
    const built = xmlOf(await nfeDraft(withItem({ vTotTrib: 1.5 })));
    const { infNFe } = parse(built.xml).NFe;
    expect(infNFe.det.imposto.vTotTrib).toBe('1.50');
    expect(infNFe.total.ICMSTot.vTotTrib).toBe('1.50');
    expect(await valid(built)).toEqual({ ok: true });
  });

  it('CSOSN 101: ICMSSN101 with pCredSN and vCredICMSSN, valid XSD', async () => {
    const built = xmlOf(
      await nfeDraft(withItem({ tax: { csosn: '101' } }), '1.25'),
    );
    expect(built.xml).toContain(
      '<ICMSSN101><orig>0</orig><CSOSN>101</CSOSN><pCredSN>1.2500</pCredSN><vCredICMSSN>0.25</vCredICMSSN></ICMSSN101>',
    );
    expect(await valid(built)).toEqual({ ok: true });
  });

  it('CSOSN 101: infCpl carries the mandatory credit sentence (CGSN 140/2018 art. 59), with the customer text and the IBPT line, valid XSD', async () => {
    const built = xmlOf(
      await nfeDraft(
        { ...withItem({ tax: { csosn: '101' } }), additionalInfo: 'Pedido 77' },
        '1.25',
      ),
    );
    const { infCpl } = parse(built.xml).NFe.infNFe.infAdic ?? { infCpl: '' };
    expect(infCpl).toBe(
      'Pedido 77 PERMITE O APROVEITAMENTO DO CRÉDITO DE ICMS NO VALOR DE R$ 0,25; CORRESPONDENTE À ALÍQUOTA DE 1,25%, NOS TERMOS DO ART. 23 DA LEI COMPLEMENTAR Nº 123, DE 2006 Val Aprox Tributos R$ 5,60 (28,00%) Fonte: IBPT',
    );
    expect(infCpl.length).toBeLessThanOrEqual(5000);
    expect(await valid(built)).toEqual({ ok: true });
  });

  it('CSOSN 102 has no credit sentence', async () => {
    const built = xmlOf(await nfeDraft(SIMPLES_102));
    expect(built.xml).not.toContain('PERMITE O APROVEITAMENTO');
  });

  it('CSOSN 101 with the rate and the credit sent in the item', async () => {
    const built = xmlOf(
      await nfeDraft(
        withItem({ tax: { csosn: '101', pCredSN: 2, vCredICMSSN: 0.4 } }),
      ),
    );
    expect(built.xml).toContain(
      '<pCredSN>2.0000</pCredSN><vCredICMSSN>0.40</vCredICMSSN>',
    );
    expect(await valid(built)).toEqual({ ok: true });
  });

  it('CSOSN 101 with no rate anywhere is refused (422 NFE_VALIDATION_FAILED, PCRED_SN_REQUIRED)', async () => {
    await expect(
      nfeDraft(withItem({ tax: { csosn: '101' } })),
    ).rejects.toMatchObject({
      response: {
        code: 'NFE_VALIDATION_FAILED',
        details: [
          expect.objectContaining({
            field: 'items[0].tax.pCredSN',
            code: 'PCRED_SN_REQUIRED',
          }),
        ],
      },
    });
  });

  it('CSOSN 500 with no data is a plain ICMSSN500 and valid', async () => {
    const built = xmlOf(await nfeDraft(withItem({ tax: { csosn: '500' } })));
    expect(built.xml).toContain(
      '<ICMSSN500><orig>0</orig><CSOSN>500</CSOSN></ICMSSN500>',
    );
    expect(await valid(built)).toEqual({ ok: true });
  });

  it('CSOSN 500 carries only the informational data the customer sent, valid XSD', async () => {
    const built = xmlOf(
      await nfeDraft(
        withItem({
          tax: {
            csosn: '500',
            vBCSTRet: 20,
            pST: 18,
            vICMSSubstituto: 1,
            vICMSSTRet: 3.6,
          },
        }),
      ),
    );
    expect(built.xml).toContain(
      '<ICMSSN500><orig>0</orig><CSOSN>500</CSOSN><vBCSTRet>20.00</vBCSTRet><pST>18.0000</pST><vICMSSubstituto>1.00</vICMSSubstituto><vICMSSTRet>3.60</vICMSSTRet></ICMSSN500>',
    );
    expect(await valid(built)).toEqual({ ok: true });
  });

  it('CSOSN 400 stays as it was (ICMSSN102)', async () => {
    const built = xmlOf(await nfeDraft(withItem({ tax: { csosn: '400' } })));
    expect(built.xml).toContain(
      '<ICMSSN102><orig>0</orig><CSOSN>400</CSOSN></ICMSSN102>',
    );
  });

  it('with no engine run (an old note) the XML has no vTotTrib', () => {
    const built = xmlOf(
      buildDraft(SIMPLES_102, issuerFixture(), SETTINGS, 'test'),
    );
    expect(built.xml).not.toContain('vTotTrib');
  });

  it('the DANFE prints the line with the additional information', async () => {
    const built = xmlOf(await nfeDraft(SIMPLES_102));
    expect(toDanfeView(built.xml).additionalInfo).toContain(
      'Val Aprox Tributos R$ 5,60 (28,00%) Fonte: IBPT',
    );
  });
});

describe('NFC-e XML with the product fiscal engine', () => {
  const nfceDraft = async (csosn?: string) => {
    const input = {
      ...NFCE_ANONIMA,
      items: [
        { ...NFCE_ANONIMA.items[0], ...(csosn ? { tax: { csosn } } : {}) },
      ],
    };
    const built = buildNfceDraft(input, issuerFixture(), SETTINGS, 'test');
    return (await service.enrich(built, input.items, { pCredSN: '1.25' }))
      .draft;
  };

  it('has vTotTrib and the line, and passes the XSD', async () => {
    const built = xmlOf(await nfceDraft());
    expect(built.xml).toContain('<vTotTrib>');
    expect(await valid(built)).toEqual({ ok: true });
  });

  it('CSOSN 101 on a NFC-e passes the XSD', async () => {
    const built = xmlOf(await nfceDraft('101'));
    expect(built.xml).toContain('<ICMSSN101>');
    expect(await valid(built)).toEqual({ ok: true });
  });

  it('the DANFCE prints the line', async () => {
    const built = xmlOf(await nfceDraft());
    expect(
      toDanfceView(built.xml, { homologation: true }).additionalInfo,
    ).toContain('Val Aprox Tributos R$');
    expect(
      toDanfceView(built.xml, { homologation: true }).additionalInfo,
    ).toContain('Fonte: IBPT');
  });
});
