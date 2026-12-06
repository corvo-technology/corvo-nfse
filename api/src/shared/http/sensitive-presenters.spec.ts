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

  it('keeps ordinary text and null as they are', () => {
    expect(maskTaxIdsInText('Procuracao ausente (E0123).')).toBe(
      'Procuracao ausente (E0123).',
    );
    expect(maskTaxIdsInText(null)).toBeNull();
  });
});
