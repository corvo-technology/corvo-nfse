import { XMLParser } from 'fast-xml-parser';
import { runValidators } from '@/modules/fiscal-core/application/emission-pipeline';
import { buildDraft } from '../nfe-draft';
import type { NfeInput } from '../nfe-input';
import { contentFromDraft, draftFromDocument } from '../nfe-draft-mapper';
import { NfeDocument } from '../nfe-document';
import { NFE_PRE_SEND_VALIDATORS } from '../validators';
import { NfeXmlBuilder } from './nfe-xml-builder';
import {
  SETTINGS,
  inputFixture,
  issuerFixture,
} from '../../testing/draft-fixture';
import { documentParams } from '../../testing/document-fixture';

const draftOf = (input: NfeInput) =>
  buildDraft(input, issuerFixture(), SETTINGS, 'test');

const xmlOf = (input: NfeInput) =>
  NfeXmlBuilder.for(draftOf(input))
    .withNumber(1, 10)
    .withCnf('12345678')
    .withIssuedAt('2026-11-26T10:00:00-03:00')
    .build().xml;

const issuesOf = (input: NfeInput) =>
  runValidators(NFE_PRE_SEND_VALIDATORS, draftOf(input), {
    environment: 'test',
  });

const MARKETPLACE = { cnpj: '11.222.333/0001-81', id: 'loja-exemplo' };

describe('NF-e indPres and intermediary (NT 2020.006)', () => {
  it('a presential sale keeps indPres 1 and carries neither indIntermed nor infIntermed', () => {
    const xml = xmlOf(inputFixture());
    expect(xml).toContain('<indPres>1</indPres><procEmi>');
    expect(xml).not.toContain('indIntermed');
    expect(xml).not.toContain('infIntermed');
  });

  it('an internet sale on the own site has indPres 2 and indIntermed 0', () => {
    const xml = xmlOf(inputFixture({ indPres: 2 }));
    expect(xml).toContain(
      '<indPres>2</indPres><indIntermed>0</indIntermed><procEmi>',
    );
    expect(xml).not.toContain('infIntermed');
  });

  it('a marketplace sale defaults to indPres 2 and names the platform right after pag', () => {
    const xml = xmlOf(inputFixture({ intermediary: MARKETPLACE }));
    expect(xml).toContain(
      '<indPres>2</indPres><indIntermed>1</indIntermed><procEmi>',
    );
    expect(xml).toMatch(
      /<\/pag><infIntermed><CNPJ>11222333000181<\/CNPJ><idCadIntTran>loja-exemplo<\/idCadIntTran><\/infIntermed>/,
    );
    const parsed = new XMLParser({ parseTagValue: false }).parse(xml) as {
      NFe: { infNFe: Record<string, unknown> };
    };
    const order = Object.keys(parsed.NFe.infNFe);
    expect(order.indexOf('infIntermed')).toBe(order.indexOf('pag') + 1);
  });

  it('keeps an explicit indPres with the intermediary (delivery)', () => {
    const xml = xmlOf(inputFixture({ indPres: 4, intermediary: MARKETPLACE }));
    expect(xml).toContain('<indPres>4</indPres><indIntermed>1</indIntermed>');
  });

  it('passes the validators for a marketplace and an own-site sale', async () => {
    expect(await issuesOf(inputFixture({ intermediary: MARKETPLACE }))).toEqual(
      [],
    );
    expect(await issuesOf(inputFixture({ indPres: 9 }))).toEqual([]);
  });

  it('takes an intermediary on a presential sale (indPres 1), as rule B25c-20 allows', async () => {
    const input = inputFixture({ indPres: 1, intermediary: MARKETPLACE });
    expect(await issuesOf(input)).toEqual([]);
    const xml = xmlOf(input);
    expect(xml).toContain(
      '<indPres>1</indPres><indIntermed>1</indIntermed><procEmi>',
    );
    expect(xml).toContain('<infIntermed><CNPJ>11222333000181</CNPJ>');
  });

  it('refuses an intermediary in person outside the store (indPres 5, rule B25c-20)', async () => {
    const issues = await issuesOf(
      inputFixture({ indPres: 5, intermediary: MARKETPLACE }),
    );
    expect(issues).toEqual([
      expect.objectContaining({
        field: 'intermediary',
        code: 'NFE_INTERMEDIARY_INVALID',
      }),
    ]);
    // Without an intermediary, indPres 5 carries no indIntermed, like indPres 1.
    expect(await issuesOf(inputFixture({ indPres: 5 }))).toEqual([]);
    expect(xmlOf(inputFixture({ indPres: 5 }))).not.toContain('indIntermed');
  });

  it('refuses an invalid platform CNPJ', async () => {
    const issues = await issuesOf(
      inputFixture({ intermediary: { cnpj: '11222333000100', id: 'loja' } }),
    );
    expect(issues).toEqual([
      expect.objectContaining({
        field: 'intermediary.cnpj',
        code: 'NFE_INTERMEDIARY_INVALID',
      }),
    ]);
  });

  it('refuses a seller id shorter than 2 or longer than 60 characters', async () => {
    for (const id of ['x', 'x'.repeat(61)])
      expect(
        await issuesOf(
          inputFixture({ intermediary: { cnpj: MARKETPLACE.cnpj, id } }),
        ),
      ).toEqual([
        expect.objectContaining({
          field: 'intermediary.id',
          code: 'NFE_INTERMEDIARY_INVALID',
        }),
      ]);
  });

  it('stores the intermediary and builds the same draft back', () => {
    const draft = draftOf(inputFixture({ intermediary: MARKETPLACE }));
    const doc = NfeDocument.create({
      ...documentParams(),
      ...contentFromDraft(draft),
    });
    const back = draftFromDocument(doc.toSnapshot(), draft.issuer);
    expect(back.indPres).toBe(2);
    expect(back.intermediary).toEqual({
      indIntermed: 1,
      cnpj: '11222333000181',
      idCadIntTran: 'loja-exemplo',
    });
  });
});
