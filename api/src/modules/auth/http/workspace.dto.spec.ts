import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { WorkspaceNameDto } from './workspace.dto';

const errors = async (name: unknown) =>
  validate(plainToInstance(WorkspaceNameDto, { name }));

describe('WorkspaceNameDto', () => {
  it.each(['AB', 'Padaria São João', 'a'.repeat(60), '  Loja 2  '])(
    'accepts %j',
    async (name) => {
      await expect(errors(name)).resolves.toHaveLength(0);
    },
  );

  it.each([
    undefined,
    '',
    ' a ',
    'a'.repeat(61),
    'Loja\u0000',
    'Loja\nDois',
    'Loja\u202eajoL',
    42,
  ])('refuses %j', async (name) => {
    await expect(errors(name)).resolves.not.toHaveLength(0);
  });

  it('trims the name', () => {
    expect(plainToInstance(WorkspaceNameDto, { name: '  Loja  ' }).name).toBe(
      'Loja',
    );
  });
});
