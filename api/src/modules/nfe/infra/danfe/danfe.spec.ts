import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import PDFDocument from 'pdfkit';
import { DanfeRenderer } from './danfe-renderer';
import {
  formatAccessKey,
  formatDecimal,
  formatNumber,
  toDanfeView,
} from './danfe-view';

const xml = readFileSync(
  join(__dirname, '__fixtures__', 'nfe-proc-simples.xml'),
  'utf8',
);
const KEY = '35261111222333000181550010000000101123456783';

/** The same NF-e with `count` items (the first one stays as it is). */
function withItems(count: number): string {
  const det = /<det nItem="1">[\s\S]*?<\/det>/.exec(xml)![0];
  const items = Array.from({ length: count }, (_, index) =>
    det
      .replace('nItem="1"', `nItem="${index + 1}"`)
      .replace('Produto de teste', `Produto de teste item ${index + 1}`),
  ).join('');
  return xml.replace(det, items);
}

/**
 * pdfkit writes glyph ids, not letters, so the text the PDF prints is read where it is drawn:
 * every string handed to `doc.text`.
 */
async function render(
  source: string,
  options: { cancelled?: boolean; homologation?: boolean } = {},
) {
  const drawn: string[] = [];
  const proto = PDFDocument.prototype as unknown as {
    text: (...args: unknown[]) => unknown;
  };
  const original = proto.text;
  const spy = jest.spyOn(proto, 'text').mockImplementation(function (
    this: unknown,
    ...args: unknown[]
  ) {
    drawn.push(String(args[0]));
    return original.apply(this, args);
  });
  try {
    const pdf = await new DanfeRenderer().render(source, {
      homologation: options.homologation ?? true,
      cancelled: options.cancelled,
    });
    return { pdf, text: drawn.join('\n') };
  } finally {
    spy.mockRestore();
  }
}

const pages = (pdf: Buffer) =>
  pdf.toString('latin1').match(/\/Type \/Page\b/g)?.length ?? 0;

describe('danfe formatters', () => {
  it('breaks the key in blocks of four and pads the number', () => {
    expect(formatAccessKey(KEY)).toBe(
      '3526 1111 2223 3300 0181 5500 1000 0000 1011 2345 6783',
    );
    expect(formatNumber('10')).toBe('000.000.010');
    expect(formatNumber('123456789')).toBe('123.456.789');
  });

  it('formats money and quantities with the comma', () => {
    expect(formatDecimal('1234.5')).toBe('1.234,50');
    expect(formatDecimal('2', 4)).toBe('2,0000');
    expect(formatDecimal(undefined)).toBe('-');
  });
});

describe('toDanfeView', () => {
  const view = toDanfeView(xml);

  it('reads the key, the number and the protocol of the nfeProc', () => {
    expect(view).toMatchObject({
      accessKey: KEY,
      number: '000.000.010',
      series: '1',
      direction: '1',
      homologation: true,
      protocol: '135260000000001 - 26/11/2026 10:00:05',
      natOp: 'Venda de mercadoria',
      totalValue: '20,00',
      issuedAt: '26/11/2026 10:00:00',
    });
  });

  it('formats the issuer and the recipient (CPF, CEP, address)', () => {
    expect(view.emitter).toMatchObject({
      name: 'Empresa Teste LTDA',
      tradeName: 'Empresa Teste',
      taxId: '11.222.333/0001-81',
      ie: '110042490114',
    });
    expect(view.emitter.addressLines[0]).toBe('Avenida Paulista, 1000');
    expect(view.recipient).toMatchObject({
      taxId: '123.456.789-09',
      zip: '01001-000',
      address: 'Rua das Flores, 10',
      state: 'SP',
    });
  });

  it('reads the item, the payment, the zeroed taxes and the transport', () => {
    expect(view.items).toHaveLength(1);
    expect(view.items[0]).toMatchObject({
      code: 'SKU1',
      ncm: '61091000',
      cst: '0102',
      cfop: '5102',
      quantity: '2,0000',
      unitPrice: '10,0000',
      total: '20,00',
      icmsValue: '0,00',
    });
    expect(view.payments).toEqual([
      { method: 'Pagamento instantâneo (PIX)', value: '20,00' },
    ]);
    expect(view.taxes.find((t) => t.label === 'VALOR DO ICMS')?.value).toBe(
      '0,00',
    );
    expect(view.transport[0].value).toBe('9 - Sem ocorrência de transporte');
    expect(view.additionalInfo).toBe('Pedido 1234 & entrega combinada');
  });

  it('prints "-" for the protocol of a bare NFe and rejects what is not an NF-e', () => {
    const bare = /<NFe[\s\S]*<\/NFe>/.exec(xml)![0];
    expect(toDanfeView(bare).protocol).toBe('-');
    expect(toDanfeView(bare).accessKey).toBe(KEY);
    expect(() => toDanfeView('<outra/>')).toThrow('not an NF-e');
  });
});

describe('DanfeRenderer', () => {
  it('is the renderer of the NF-e', () => {
    expect(new DanfeRenderer().type).toBe('nfe');
  });

  it('draws a one-page A4 DANFE with the key, the marks and the stub', async () => {
    const { pdf, text } = await render(xml);
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pages(pdf)).toBe(1);
    expect(text).toContain(formatAccessKey(KEY));
    expect(text).toContain('SEM VALOR FISCAL');
    expect(text).toContain('DANFE');
    expect(text).toContain('RECEBEMOS DE Empresa Teste LTDA');
    expect(text).toContain('Folha 1/1');
    expect(text).toContain('135260000000001 - 26/11/2026 10:00:05');
    expect(text).not.toContain('CANCELADA');
  });

  it('prints the nome fantasia with the razão social below it, and only the razão social without one', async () => {
    const lines = (text: string) => text.split('\n');
    const withTrade = lines((await render(xml)).text);
    const trade = withTrade.indexOf('Empresa Teste');
    expect(trade).toBeGreaterThan(-1);
    expect(withTrade[trade + 1]).toBe('Empresa Teste LTDA');

    const noTrade = xml.replace(/<xFant>[^<]*<\/xFant>/, '');
    expect(toDanfeView(noTrade).emitter.tradeName).toBeNull();
    const without = lines((await render(noTrade)).text);
    expect(without).not.toContain('Empresa Teste');
    expect(without).toContain('Empresa Teste LTDA');

    // A nome fantasia equal to the razão social is printed once.
    const same = xml.replace(
      /<xFant>[^<]*<\/xFant>/,
      '<xFant>Empresa Teste LTDA</xFant>',
    );
    const once = lines((await render(same)).text);
    const header = once.slice(0, once.indexOf('Empresa Teste LTDA') + 2);
    expect(header.filter((l) => l === 'Empresa Teste LTDA')).toHaveLength(1);
  });

  it('keeps a long razão social whole under a long nome fantasia, on one page, with a four-line address', async () => {
    const legal = 'MARIA APARECIDA DOS SANTOS OLIVEIRA DE SOUZA 11222333000181';
    const trade = 'Perfumaria e Cosméticos Importados Exemplo';
    const long = xml
      .replace(/<xNome>Empresa Teste LTDA<\/xNome>/, `<xNome>${legal}</xNome>`)
      .replace(/<xFant>[^<]*<\/xFant>/, `<xFant>${trade}</xFant>`)
      .replace(/<\/enderEmit>/, '<fone>1133334444</fone></enderEmit>');
    const view = toDanfeView(long);
    expect(view.emitter.addressLines).toHaveLength(4);
    const { pdf, text } = await render(long);
    expect(pages(pdf)).toBe(1);
    const lines = text.split('\n');
    // Handed whole to the renderer, which wraps it in two lines instead of cutting it at one.
    expect(lines[lines.indexOf(trade) + 1]).toBe(legal);
    expect(text).toContain(view.emitter.addressLines.join('\n'));
  });

  it('prints the protocol with its date and time, as the SEFAZ answers', async () => {
    const protocol = xml.replace(
      /<dhRecbto>[^<]*<\/dhRecbto>/,
      '<dhRecbto>2026-11-27T14:35:09-03:00</dhRecbto>',
    );
    const { text } = await render(protocol);
    expect(text).toContain('135260000000001 - 27/11/2026 14:35:09');
    expect(text).not.toContain('- - -');
  });

  it('adds the CANCELADA mark and drops the homologation one when asked', async () => {
    const { text } = await render(xml, {
      cancelled: true,
      homologation: false,
    });
    expect(text).toContain('CANCELADA');
    // What is left is the recipient name the SEFAZ requires in homologation (stub and recipient).
    const marks = (value: string) => value.split('SEM VALOR FISCAL').length - 1;
    expect(marks(text)).toBe(2);
    expect(marks((await render(xml)).text)).toBe(3);
  });

  it('breaks 60 items over two pages, repeating the column header', async () => {
    const { pdf, text } = await render(withItems(60));
    expect(pages(pdf)).toBeGreaterThanOrEqual(2);
    expect(text).toContain('Produto de teste item 60');
    expect(text).toContain(`Folha 2/${pages(pdf)}`);
    expect(text.split('DESCRIÇÃO DO PRODUTO / SERVIÇO').length - 1).toBe(
      pages(pdf),
    );
    expect(text.split(formatAccessKey(KEY)).length - 1).toBe(pages(pdf));
    expect(text).toContain('SEM VALOR FISCAL');
  });

  describe('note issued in the SVC', () => {
    const svc = (tpEmis: '6' | '7') =>
      xml.replace(
        '<tpEmis>1</tpEmis>',
        `<tpEmis>${tpEmis}</tpEmis><dhCont>2026-11-26T12:00:00-03:00</dhCont><xJust>SEFAZ de origem indisponivel</xJust>`,
      );

    it('reads the contingency of the ide group', () => {
      expect(toDanfeView(svc('6')).contingency).toBe(
        'EMITIDA EM CONTINGÊNCIA SVC-AN em 26/11/2026 12:00:00. Motivo: SEFAZ de origem indisponivel',
      );
      expect(toDanfeView(svc('7')).contingency).toContain('SVC-RS');
    });

    it('prints "EMITIDA EM CONTINGÊNCIA SVC" with the date and the reason', async () => {
      const { text } = await render(svc('6'));
      expect(text).toContain('EMITIDA EM CONTINGÊNCIA SVC-AN em 26/11/2026');
      expect(text).toContain('SEFAZ de origem indisponivel');
    });

    it('a normal note has no contingency notice and prints exactly what it did', async () => {
      expect(toDanfeView(xml).contingency).toBeNull();
      expect((await render(xml)).text).not.toContain('CONTINGÊNCIA');
    });
  });
});
