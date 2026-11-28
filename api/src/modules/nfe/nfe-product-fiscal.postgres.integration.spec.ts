import { XMLParser } from 'fast-xml-parser';
import { XmllintSchemaValidator } from '@/infra/external/nfe/sefaz/schema-validator';
import { toDanfceView } from '@/modules/nfce/infra/danfce/danfce-view';
import { toDanfeView } from './infra/danfe/danfe-view';
import { fixtureIbptTable } from './testing/ibpt-fixture';
import { createNfeStack, type NfeStack } from './testing/nfe-stack';
import {
  createPostgresHarness,
  describePostgres,
  type PostgresHarness,
} from './testing/postgres-harness';

const schema = new XmllintSchemaValidator();

describePostgres(
  'NF-e and NFC-e with the product fiscal engine on PostgreSQL',
  () => {
    let h: PostgresHarness;
    let s: NfeStack;

    beforeAll(async () => {
      h = await createPostgresHarness('nfeprodfiscal');
      s = createNfeStack(h, {
        ibpt: fixtureIbptTable(),
        settings: { pCredSN: '1.2500' },
      });
    }, 120000);

    afterAll(async () => {
      await h.close();
    });

    beforeEach(() => {
      s.redis.values.clear();
      s.redis.sets.clear();
    });

    const emitNfe = async (csosn?: string) => {
      const base = s.input('FAKE-100');
      const accepted = await s.intake.submit(
        h.tenantId,
        'test',
        {
          ...base,
          items: [{ ...base.items[0], ...(csosn ? { tax: { csosn } } : {}) }],
        },
        `k-${Math.random().toString(36).slice(2)}`,
      );
      await s.emit.process(accepted.id, h.tenantId, 'test');
      return accepted.id;
    };

    const storedCalc = async (id: string) => {
      const rows: Array<{ fiscal_calc: Record<string, unknown> | null }> =
        await h.admin.query(
          `SELECT fiscal_calc FROM "${h.schema}".nfe_document_items WHERE document_id = $1`,
          [id],
        );
      return rows[0].fiscal_calc;
    };

    const parse = (xml: string) =>
      new XMLParser({ parseTagValue: false }).parse(xml) as {
        NFe: {
          infNFe: {
            det: { imposto: Record<string, unknown> };
            total: { ICMSTot: Record<string, string> };
            infAdic: { infCpl: string };
          };
        };
      };

    it('NF-e CSOSN 102: the item stores the IBPT result and the signed XML has vTotTrib and the line', async () => {
      const id = await emitNfe();
      expect(await storedCalc(id)).toMatchObject({
        vTotTrib: '5.60',
        approximateTaxes: {
          total: '5.60',
          percent: '28.00',
          source: 'IBPT',
          version: 'TEST.1',
        },
      });
      const row = await s.row(id);
      expect(row.status).toBe('authorized');
      const xml = String(row.signed_xml);
      const { infNFe } = parse(xml).NFe;
      expect(infNFe.det.imposto.vTotTrib).toBe('5.60');
      expect(infNFe.total.ICMSTot.vTotTrib).toBe('5.60');
      expect(infNFe.infAdic.infCpl).toBe(
        'Val Aprox Tributos R$ 5,60 (28,00%) Fonte: IBPT',
      );
      expect(toDanfeView(xml).additionalInfo).toContain('Fonte: IBPT');
    });

    it('NF-e CSOSN 101: pCredSN of the company and vCredICMSSN in the signed XML, valid XSD', async () => {
      const id = await emitNfe('101');
      expect(await storedCalc(id)).toMatchObject({
        pCredSN: '1.2500',
        vCredICMSSN: '0.25',
      });
      const xml = String((await s.row(id)).signed_xml);
      expect(xml).toContain(
        '<ICMSSN101><orig>0</orig><CSOSN>101</CSOSN><pCredSN>1.2500</pCredSN><vCredICMSSN>0.25</vCredICMSSN></ICMSSN101>',
      );
      expect(await schema.validate(xml, 'nfe')).toMatchObject({ ok: true });
    });

    it('NF-e CSOSN 500: plain ICMSSN500 in the signed XML', async () => {
      const id = await emitNfe('500');
      const xml = String((await s.row(id)).signed_xml);
      expect(xml).toContain(
        '<ICMSSN500><orig>0</orig><CSOSN>500</CSOSN></ICMSSN500>',
      );
    });

    it('NFC-e: the same engine, vTotTrib in the signed XML and the line in the DANFCE', async () => {
      const id = await s.issueNfce('FAKE-100');
      expect(await storedCalc(id)).toMatchObject({ vTotTrib: '5.60' });
      const xml = String((await s.row(id)).signed_xml);
      expect(parse(xml).NFe.infNFe.total.ICMSTot.vTotTrib).toBe('5.60');
      expect(
        toDanfceView(xml, { homologation: true }).additionalInfo,
      ).toContain('Val Aprox Tributos R$ 5,60 (28,00%) Fonte: IBPT');
    });

    it('a note stored without the engine (fiscal_calc null) still builds, with no vTotTrib', async () => {
      const id = await emitNfe();
      await h.admin.query(
        `UPDATE "${h.schema}".nfe_document_items SET fiscal_calc = NULL WHERE document_id = $1`,
        [id],
      );
      const doc = await s.documents.findById(id, h.tenantId, 'test');
      expect(doc!.toSnapshot().items[0].calc).toBeNull();
    });
  },
);
