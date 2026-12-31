import { buildNfceDraft } from '@/modules/nfce/domain/nfce-draft';
import { NfceRequestDto } from '@/modules/nfce/http/nfce.dto';
import { XmllintSchemaValidator } from '@/infra/external/nfe/sefaz/schema-validator';
import { withStructuralSignature } from '@/infra/external/nfe/sefaz/xml-signer';
import { validateDto } from '@/shared/http/validate-dto';
import { repeatRequest } from '../application/nfe-repeat';
import { nfeRequestHash } from '../application/nfe-request-hash';
import { toNfeResponse } from '../http/nfe-response.dto';
import { NfeRequestDto } from '../http/nfe.dto';
import { toDanfeView } from '../infra/danfe/danfe-view';
import { NfeDocumentMapper } from '../infra/nfe-document.mapper';
import {
  SETTINGS,
  draftFixture,
  inputFixture,
  issuerFixture,
} from '../testing/draft-fixture';
import { documentParams } from '../testing/document-fixture';
import { NfeXmlBuilder } from './builder/nfe-xml-builder';
import { NfeDocument } from './nfe-document';
import type { NfeDraft } from './nfe-draft';
import { contentFromDraft, draftFromDocument } from './nfe-draft-mapper';
import type { NfeInput } from './nfe-input';

const VALUES = [0, 1, 2, 3, 4, 9] as const;

const withFreight = (overrides: Partial<NfeInput> = {}): Partial<NfeInput> => ({
  items: [{ ...inputFixture().items[0], freight: 12.5 }],
  payments: [{ tPag: '17', amount: 32.5 }],
  ...overrides,
});

const build = (draft: NfeDraft) =>
  NfeXmlBuilder.for(draft)
    .withNumber(1, 10)
    .withCnf('12345678')
    .withIssuedAt('2026-11-26T10:00:00-03:00')
    .withVerProc('Corvo 0.0.1')
    .withRespTec({
      cnpj: '11222333000181',
      contact: 'Corvo Suporte',
      email: 'suporte@corvo.tech',
      phone: '1133334444',
    })
    .build();

const modFreteOf = (xml: string): string | undefined =>
  /<transp><modFrete>(\d)<\/modFrete><\/transp>/.exec(xml)?.[1];

const documentOf = (input: Partial<NfeInput>) =>
  NfeDocument.create({
    ...documentParams(),
    ...contentFromDraft(draftFixture(input)),
  });

describe('NF-e modFrete (MOC 7.0, field X02)', () => {
  it('without the field: 0 when the items charge freight, 9 when none does', () => {
    expect(modFreteOf(build(draftFixture(withFreight())).xml)).toBe('0');
    expect(modFreteOf(build(draftFixture()).xml)).toBe('9');
  });

  it.each(VALUES)('the value %i sent reaches the XML as it is', (modFrete) => {
    for (const input of [withFreight({ modFrete }), { modFrete }])
      expect(modFreteOf(build(draftFixture(input)).xml)).toBe(String(modFrete));
  });

  it('the DTO takes the six values, as a number or text, and refuses any other', async () => {
    for (const value of [...VALUES, '0', '9'])
      await expect(
        validateDto(NfeRequestDto, { ...inputFixture(), modFrete: value }),
      ).resolves.toMatchObject({ modFrete: Number(value) });
    for (const value of [5, 6, 8, -1, 1.5, 'cif', ''])
      await expect(
        validateDto(NfeRequestDto, { ...inputFixture(), modFrete: value }),
      ).rejects.toThrow();
  });

  it.each([
    ['0', withFreight()],
    ['9', {}],
  ])('the XML with modFrete %s passes the XSD', async (expected, input) => {
    const built = build(draftFixture(input));
    expect(modFreteOf(built.xml)).toBe(expected);
    expect(
      await new XmllintSchemaValidator().validate(
        withStructuralSignature(built.xml, built.referenceTag),
        'nfe',
      ),
    ).toEqual({ ok: true });
  });

  it('is stored in `transport`, read back from the row and used by the next XML', () => {
    const mapper = new NfeDocumentMapper();
    const doc = documentOf({ modFrete: 3 });
    const row = mapper.toPersistence(doc);
    expect(row.transport).toEqual({ modFrete: 3 });
    const back = mapper
      .toDomain(row, mapper.itemsToPersistence(doc.toSnapshot()))
      .toSnapshot();
    expect(back.transport).toEqual({ modFrete: 3 });
    const again = build(draftFromDocument(back, issuerFixture()));
    expect(modFreteOf(again.xml)).toBe('3');
  });

  it('a note already saved with 9 and freight keeps what was recorded', () => {
    const doc = documentOf(withFreight({ modFrete: 9 }));
    const draft = draftFromDocument(doc.toSnapshot(), issuerFixture());
    expect(modFreteOf(build(draft).xml)).toBe('9');
  });

  it.each([
    [withFreight(), '0 - Contratação do frete por conta do remetente (CIF)'],
    [{}, '9 - Sem ocorrência de transporte'],
  ])('the DANFE labels it', (input, label) => {
    const view = toDanfeView(build(draftFixture(input)).xml);
    expect(view.transport[0]).toEqual({ label: 'FRETE', value: label });
  });

  it('the API answer of an NF-e shows it; the NFC-e has no such field', () => {
    expect(toNfeResponse(documentOf(withFreight()))).toHaveProperty(
      'modFrete',
      0,
    );
    expect(
      toNfeResponse(NfeDocument.create(documentParams({ model: 65 }))),
    ).not.toHaveProperty('modFrete');
  });

  it('the NFC-e with freight stays 9 and does not take the field', async () => {
    const { companyId, items, payments } = inputFixture(withFreight());
    const body = { companyId, items, payments };
    const draft = buildNfceDraft(body, issuerFixture(), SETTINGS, 'test');
    expect(draft.modFrete).toBe(9);
    expect(contentFromDraft(draft).transport).toEqual({ modFrete: 9 });
    await expect(
      validateDto(NfceRequestDto, { ...body, modFrete: 0 }),
    ).rejects.toThrow();
  });

  it.each(VALUES)('repeating takes the %i of the original note', (modFrete) => {
    // 9 with freight charged is the one exception, checked below.
    const original = modFrete === 9 ? { modFrete } : withFreight({ modFrete });
    expect(repeatRequest(documentOf(original)).modFrete).toBe(modFrete);
  });

  it('repeating a note with 9 and freight charged leaves it out, for the new rule', () => {
    const body = repeatRequest(documentOf(withFreight({ modFrete: 9 })));
    expect(body.modFrete).toBeUndefined();
  });

  it('a request without the field keeps the idempotency hash it had before', async () => {
    const dto = await validateDto(NfeRequestDto, inputFixture());
    expect(nfeRequestHash(dto)).toBe(
      'eadd005ce1d5ed07dfd2180cf40428e099cfb52ff02e640159d55f317ced70c2',
    );
  });
});
