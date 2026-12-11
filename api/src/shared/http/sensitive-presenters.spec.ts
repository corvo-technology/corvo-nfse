import { maskTaxIdsInText } from './sensitive-presenters';

describe('maskTaxIdsInText', () => {
  it('hides formatted and plain CNPJ and CPF', () => {
    const text =
      'O certificado de 123.456.789-09 e de 12345678909 nao serve para 11.222.333/0001-81 nem 11222333000181.';
    const out = maskTaxIdsInText(text)!;
    expect(out).not.toMatch(/\d{6}/);
    expect(out).toContain('[CPF oculto]');
    expect(out).toContain('[CNPJ oculto]');
  });

  it('hides the alphanumeric CNPJ, plain and punctuated', () => {
    const out = maskTaxIdsInText(
      'Titular 12.ABC.345/01DE-35 e 12ABC34501DE35 sem procuração.',
    )!;
    expect(out).not.toContain('ABC');
    expect(out).not.toContain('01DE');
    expect(out.match(/\[CNPJ oculto\]/g)).toHaveLength(2);
  });

  it('hides a CPF and a CNPJ written with spaces', () => {
    const out = maskTaxIdsInText(
      'CPF 123 456 789 09 e CNPJ 11 222 333 0001 81, também 11.222.333/0001 - 81.',
    )!;
    expect(out).not.toMatch(/\d{3}/);
    expect(out).toContain('[CPF oculto]');
    expect(out.match(/\[CNPJ oculto\]/g)).toHaveLength(2);
  });

  it('keeps ordinary text and null as they are', () => {
    expect(maskTaxIdsInText('Procuracao ausente (E0123).')).toBe(
      'Procuracao ausente (E0123).',
    );
    expect(maskTaxIdsInText(null)).toBeNull();
  });
});
