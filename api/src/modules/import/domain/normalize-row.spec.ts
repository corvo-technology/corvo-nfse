import { normalizeRow } from './normalize-row';

const TODAY = '2026-11-07';
const base = { descricao: 'Consultoria', valor: '100,00' };

describe('normalizeRow', () => {
  it.each([
    ['1.234,56', 1234.56],
    ['1234.56', 1234.56],
    ['R$ 1.234,56', 1234.56],
    ['1234,5', 1234.5],
    ['1.234', 1234],
    ['10', 10],
    ['0,07', 0.07],
    ['120', 120],
  ])('reads %s as %s', (valor, amount) => {
    expect(normalizeRow({ ...base, valor }, TODAY).item.amount).toBe(amount);
  });

  it.each(['abc', '1,234,56', '-5', '10,999', ''])(
    'leaves %j for validation to reject',
    (valor) => {
      const amount = normalizeRow({ ...base, valor }, TODAY).item.amount;
      expect(typeof amount === 'number').toBe(false);
    },
  );

  it('strips punctuation from documents and the prestador CNPJ', () => {
    const out = normalizeRow(
      {
        ...base,
        tomadorDocumento: '123.456.789-09',
        tomadorNome: ' Ana ',
        tomadorEmail: 'a@x.com',
        cnpjPrestador: '12.345.678/0001-95',
      },
      TODAY,
    );
    expect(out.cnpjPrestador).toBe('12345678000195');
    expect(out.item).toMatchObject({
      customer: { taxId: '12345678909', name: 'Ana', email: 'a@x.com' },
      service: { description: 'Consultoria' },
    });
  });

  it('keeps the letters of an alphanumeric CNPJ, uppercased and without punctuation', () => {
    const out = normalizeRow(
      {
        ...base,
        tomadorDocumento: '12.abc.345/01de-35',
        cnpjPrestador: '12.ABC.345/01DE-35',
      },
      TODAY,
    );
    expect(out.cnpjPrestador).toBe('12ABC34501DE35');
    expect(out.item).toMatchObject({ customer: { taxId: '12ABC34501DE35' } });
  });

  it('accepts both date formats, defaults to today and keeps junk for validation', () => {
    expect(
      normalizeRow({ ...base, dataCompetencia: '07/11/2026' }, TODAY).item
        .competenceDate,
    ).toBe('2026-11-07');
    expect(
      normalizeRow({ ...base, dataCompetencia: '2026-11-06' }, TODAY).item
        .competenceDate,
    ).toBe('2026-11-06');
    expect(normalizeRow(base, TODAY).item.competenceDate).toBe(TODAY);
    expect(
      normalizeRow({ ...base, dataCompetencia: '31/02/2026' }, TODAY).item
        .competenceDate,
    ).toBe('31/02/2026');
  });

  it('omits the customer when none of its cells is filled and sets the service code only when given', () => {
    const none = normalizeRow(base, TODAY).item;
    expect(none.customer).toBeUndefined();
    expect((none.service as Record<string, unknown>).code).toBeUndefined();
    expect(
      (
        normalizeRow({ ...base, codigoServico: '010101' }, TODAY).item
          .service as { code: string }
      ).code,
    ).toBe('010101');
  });

  it('restores the leading zeros Excel drops from CPF and CNPJ typed as numbers', () => {
    const out = normalizeRow(
      {
        ...base,
        tomadorDocumento: '1234567890',
        cnpjPrestador: '345678000195',
      },
      TODAY,
    );
    expect(out.item.customer).toMatchObject({ taxId: '01234567890' });
    expect(out.cnpjPrestador).toBe('00345678000195');
    expect(
      normalizeRow({ ...base, tomadorDocumento: '1234567890123' }, TODAY).item
        .customer,
    ).toMatchObject({ taxId: '01234567890123' });
    expect(
      normalizeRow({ ...base, tomadorDocumento: '52998224725' }, TODAY).item
        .customer,
    ).toMatchObject({ taxId: '52998224725' });
    expect(
      normalizeRow({ ...base, tomadorDocumento: '123' }, TODAY).item.customer,
    ).toMatchObject({ taxId: '123' });
  });

  it('accepts dates with one-digit day or month and with - or . as separator', () => {
    for (const [raw, iso] of [
      ['7/11/2026', '2026-11-07'],
      ['07-11-2026', '2026-11-07'],
      ['7.1.2026', '2026-01-07'],
      ['31/12/2026', '2026-12-31'],
    ] as const)
      expect(
        normalizeRow({ ...base, dataCompetencia: raw }, TODAY).item
          .competenceDate,
      ).toBe(iso);
    expect(
      normalizeRow({ ...base, dataCompetencia: '31/2/2026' }, TODAY).item
        .competenceDate,
    ).toBe('31/2/2026');
  });

  it('reads the purchase order and the notes when the cells are filled', () => {
    const filled = normalizeRow(
      { ...base, pedido: ' PO-4521 ', observacoes: ' Parcela 2 de 3 ' },
      TODAY,
    ).item;
    expect(filled.purchaseOrder).toBe('PO-4521');
    expect(filled.notes).toBe('Parcela 2 de 3');

    const empty = normalizeRow({ ...base, pedido: '  ' }, TODAY).item;
    expect(empty).not.toHaveProperty('purchaseOrder');
    expect(empty).not.toHaveProperty('notes');
  });

  it('reads a customer abroad from its optional columns, without CPF or CNPJ', () => {
    const { item } = normalizeRow(
      {
        ...base,
        tomadorNome: 'Acme Inc.',
        tomadorNif: ' 12-3456789 ',
        tomadorPais: 'us',
        tomadorCodigoPostal: '94105',
        tomadorCidade: 'San Francisco',
        tomadorRegiao: 'CA',
        tomadorLogradouro: '1 Market St',
        tomadorNumero: '100',
        tomadorBairro: 'SoMa',
      },
      TODAY,
    );
    expect(item.customer).toEqual({
      name: 'Acme Inc.',
      foreign: {
        taxId: '12-3456789',
        country: 'US',
        postalCode: '94105',
        city: 'San Francisco',
        region: 'CA',
        street: '1 Market St',
        number: '100',
        district: 'SoMa',
      },
    });
  });

  it('translates the reason for having no tax id and leaves an unknown one for validation', () => {
    const reasonOf = (tomadorSemNif: string) =>
      (
        normalizeRow({ ...base, tomadorPais: 'US', tomadorSemNif }, TODAY).item
          .customer as { foreign: { noTaxIdReason: string } }
      ).foreign.noTaxIdReason;
    expect(reasonOf('Dispensado')).toBe('exempt');
    expect(reasonOf('Não exigido')).toBe('not_required');
    expect(reasonOf('not_required')).toBe('not_required');
    expect(reasonOf('outro')).toBe('outro');
  });

  it('keeps a Brazilian customer untouched when no column of a customer abroad is filled', () => {
    const { item } = normalizeRow(
      { ...base, tomadorDocumento: '52998224725', tomadorNome: 'Maria' },
      TODAY,
    );
    expect(item.customer).toEqual({ taxId: '52998224725', name: 'Maria' });
  });
});
