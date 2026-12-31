import { matchesWorkspaceName } from './workspace-name-match';

describe('the name typed to confirm a deletion', () => {
  it.each([
    'Loja São João',
    'loja são joão',
    'LOJA SÃO JOÃO',
    '  Loja São João  ',
    'Loja   São  João',
  ])('accepts %j', (typed) => {
    expect(matchesWorkspaceName(typed, 'Loja São João')).toBe(true);
  });

  it.each(['', 'Loja Sao Joao', 'LojaSão João', 'Loja São', 'Loja São João 2'])(
    'refuses %j',
    (typed) => {
      expect(matchesWorkspaceName(typed, 'Loja São João')).toBe(false);
    },
  );
});
