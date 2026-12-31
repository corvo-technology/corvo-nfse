import { buildDraftBody } from './nfe-draft';
import { cardValidator } from './validators/card.validator';
import { draftFixture } from '../testing/draft-fixture';
import { NfeXmlBuilder } from './builder/nfe-xml-builder';

describe('payment description (xPag)', () => {
  const input = {
    payments: [{ tPag: '99', amount: 20, description: 'Pago na plataforma' }],
  };

  it('goes to the XML right after tPag', () => {
    const built = NfeXmlBuilder.for(draftFixture(input))
      .withNumber(1, 1)
      .withCnf('12345678')
      .withIssuedAt('2026-12-31T10:00:00-03:00')
      .withVerProc('Corvo')
      .build();
    expect(built.xml).toContain(
      '<tPag>99</tPag><xPag>Pago na plataforma</xPag><vPag>20.00</vPag>',
    );
  });

  it('is refused with another payment type, and absent when not sent', async () => {
    const wrong = draftFixture({
      payments: [{ tPag: '01', amount: 20, description: 'x y' }],
    });
    await expect(
      Promise.resolve(
        cardValidator.validate(wrong, { environment: 'test' } as never),
      ),
    ).resolves.toMatchObject([{ code: 'PAYMENT_DESCRIPTION_NOT_ALLOWED' }]);
    expect(
      Object.keys(
        buildDraftBody(
          { items: [], payments: [{ tPag: '01', amount: 1 }] },
          {
            defaultNatOp: 'Venda',
            defaultOrigin: 0,
            defaultCsosn: '102',
            defaultPisCst: '49',
            defaultCofinsCst: '49',
          },
        ).payments[0],
      ),
    ).not.toContain('description');
  });
});
