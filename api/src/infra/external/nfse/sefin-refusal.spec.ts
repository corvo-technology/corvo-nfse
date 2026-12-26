import { HttpStatusError, ReceitaRejectionError } from 'open-nfse';
import { sefinRefusalFacts } from './sefin-refusal';

// The jest mock of open-nfse (test/__mocks__) builds this error from (message, code).
const MockedReceitaRejectionError = ReceitaRejectionError as unknown as new (
  message: string,
  code: string,
) => ReceitaRejectionError;

const http = (status: number, body?: string) =>
  new HttpStatusError(status, body);

describe('sefinRefusalFacts', () => {
  it.each([
    ['a loose string', '{"erro":"Acesso negado"}'],
    ['a string in erros', '{"erros":"Bloqueado"}'],
    ['an empty array', '{"erros":[]}'],
    ['an item with no codigo or descricao', '{"erros":[{"x":1}]}'],
    ['HTML', '<html><body>Request blocked</body></html>'],
    ['an empty body', ''],
  ])('%s is not a Sefin answer', (_name, body) => {
    const facts = sefinRefusalFacts(http(403, body));
    expect(facts.sefinResponse).toBe(false);
    expect(facts.errors).toEqual([]);
    expect(facts.httpStatus).toBe(403);
  });

  it('a body with a valid Sefin item is a Sefin answer', () => {
    const facts = sefinRefusalFacts(
      http(403, '{"erro":[{"codigo":"E0999","descricao":"Sem procuração"}]}'),
    );
    expect(facts.sefinResponse).toBe(true);
    expect(facts.errors).toEqual([
      { codigo: 'E0999', descricao: 'Sem procuração' },
    ]);
  });

  it('a ReceitaRejectionError is a Sefin answer', () => {
    const facts = sefinRefusalFacts(
      new MockedReceitaRejectionError('Duplicada', 'E0014'),
    );
    expect(facts.sefinResponse).toBe(true);
    expect(facts.errors).toEqual([{ codigo: 'E0014', descricao: 'Duplicada' }]);
  });

  it('any other error carries no facts', () => {
    expect(sefinRefusalFacts(new Error('x'))).toEqual({
      sefinResponse: false,
      errors: [],
    });
  });
});
