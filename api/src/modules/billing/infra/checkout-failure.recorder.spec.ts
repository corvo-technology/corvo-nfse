import type { DataSource } from 'typeorm';
import { CheckoutFailureRecorder } from './checkout-failure.recorder';

const tenant = '11111111-1111-4111-8111-111111111111';

function setup(query: jest.Mock) {
  const dataSource = {
    options: { schema: 'corvo' },
    query,
  } as unknown as DataSource;
  return new CheckoutFailureRecorder(dataSource);
}

describe('CheckoutFailureRecorder', () => {
  it('grava a falha com o provedor, o tipo e o motivo', async () => {
    const query = jest.fn().mockResolvedValue([]);
    await setup(query).record({
      tenantId: tenant,
      provider: 'woovi',
      kind: 'plan',
      reason: 'PIX_UNAVAILABLE',
    });
    expect(query).toHaveBeenCalledTimes(1);
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('"corvo"."checkout_failures"'),
      [tenant, 'woovi', 'plan', 'PIX_UNAVAILABLE'],
    );
  });

  it('nunca lança: se o banco falhar, o erro do cliente segue como estava', async () => {
    const query = jest.fn().mockRejectedValue(new Error('db down'));
    await expect(
      setup(query).record({
        tenantId: tenant,
        provider: 'stripe',
        kind: 'avulso',
        reason: 'Error',
      }),
    ).resolves.toBeUndefined();
  });
});
