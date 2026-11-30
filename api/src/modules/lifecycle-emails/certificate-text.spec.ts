import { certificateText } from './lifecycle-emails.service';

describe('certificateText', () => {
  it.each([
    [12, 'Certificado A1 de Acme vence em 12 dias'],
    [1, 'Certificado A1 de Acme vence em 1 dia'],
    [0, 'Certificado A1 de Acme vence hoje'],
    [-1, 'Certificado A1 de Acme venceu há 1 dia'],
    [-3, 'Certificado A1 de Acme venceu há 3 dias'],
  ])('%i dias', (days, expected) => {
    expect(certificateText('Acme', days)).toBe(expected);
  });
});
