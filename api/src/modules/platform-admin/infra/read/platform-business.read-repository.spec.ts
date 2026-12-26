import type { ConfigService } from '@nestjs/config';
import type { DataSource } from 'typeorm';
import { PricingService } from '@/modules/plans/application/pricing.service';
import type { PlatformReadSession } from '../platform-read-session';
import {
  PlatformBusinessReadRepository,
  saoPauloMonthStart,
} from './platform-business.read-repository';

const NOW = new Date('2026-12-12T15:00:00Z');

function build(env: Record<string, string>, answers: unknown[][]) {
  const q = jest.fn();
  for (const a of answers) q.mockResolvedValueOnce(a);
  const run = jest.fn((work: (qq: typeof q) => Promise<unknown>) => work(q));
  const repo = new PlatformBusinessReadRepository(
    { run } as unknown as PlatformReadSession,
    { options: { schema: 'corvo' } } as unknown as DataSource,
    { get: (k: string) => env[k] } as unknown as ConfigService,
    new PricingService(),
  );
  return { repo, q };
}

const DOCS = [
  [{ authorized: '7', rejected: '1' }],
  [
    { model: '55', authorized: '2', rejected: '0' },
    { model: '65', authorized: '5', rejected: '3' },
  ],
];

describe('saoPauloMonthStart', () => {
  it('01:00Z do dia 1º ainda é o mês anterior em BRT', () => {
    expect(
      saoPauloMonthStart(new Date('2026-12-01T01:00:00Z')).toISOString(),
    ).toBe('2026-11-01T03:00:00.000Z');
    expect(saoPauloMonthStart(NOW).toISOString()).toBe(
      '2026-12-01T03:00:00.000Z',
    );
  });
});

describe('PlatformBusinessReadRepository', () => {
  it('billing ligado: assinantes por plano e meio, MRR com anual/12, fluxo do mês', async () => {
    const { repo } = build(
      { DEPLOYMENT_MODE: 'cloud', PAYMENT_ALLOWED_PROVIDERS: 'stripe,woovi' },
      [
        ...DOCS,
        [
          { plan_slug: 'solo', card: true, cycle: 'monthly', n: '2' },
          { plan_slug: 'solo', card: false, cycle: 'annual', n: '1' },
          { plan_slug: 'equipe', card: false, cycle: 'monthly', n: '1' },
        ],
        [{ new_n: '3', canceled_n: '1', revenue: '45000', abandoned: '4' }],
      ],
    );
    const out = await repo.snapshot(NOW);
    expect(out.monthStart).toBe('2026-12-01T03:00:00.000Z');
    expect(out.documents).toEqual({
      nfse: { authorized: 7, rejected: 1 },
      nfe: { authorized: 2, rejected: 0 },
      nfce: { authorized: 5, rejected: 3 },
    });
    expect(out.billing).toEqual({
      activeSubscribers: {
        total: 4,
        byPlan: [
          { planSlug: 'solo', count: 3 },
          { planSlug: 'equipe', count: 1 },
        ],
        byMethod: { card: 2, pix: 2 },
      },
      // solo mensal 5990 x2 + solo anual (4190 x 12 / 12 = 4190) + equipe 11990
      mrrCents: 5990 * 2 + 4190 + 11990,
      newThisMonth: 3,
      canceledThisMonth: 1,
      revenueThisMonthCents: 45000,
      abandonedCheckouts: 4,
    });
  });

  it('a consulta de assinantes só conta plano ativo com paid_until no futuro', async () => {
    const { repo, q } = build(
      { DEPLOYMENT_MODE: 'cloud', PAYMENT_ALLOWED_PROVIDERS: 'stripe' },
      [...DOCS, [], [{}]],
    );
    const out = await repo.snapshot(NOW);
    const call = (q.mock.calls as unknown[][])[2];
    expect(String(call[0])).toMatch(
      /stripe_status = 'active' AND b\.paid_until > \$1/,
    );
    expect(call[1]).toEqual([NOW, ['solo', 'equipe', 'empresa', 'escala']]);
    expect(out.billing?.activeSubscribers.total).toBe(0);
    expect(out.billing?.mrrCents).toBe(0);
  });

  it('self-hosted: só as notas, sem consultar cobrança', async () => {
    const { repo, q } = build(
      { DEPLOYMENT_MODE: 'self_hosted', PAYMENT_ALLOWED_PROVIDERS: 'stripe' },
      DOCS,
    );
    const out = await repo.snapshot(NOW);
    expect(out.billing).toBeNull();
    expect(q).toHaveBeenCalledTimes(2);
    for (const call of q.mock.calls as unknown[][])
      expect(String(call[0])).not.toMatch(/tenant_billing|payment_intents/);
  });

  it('cloud sem provedor de pagamento: sem bloco de cobrança', async () => {
    const { repo } = build(
      { DEPLOYMENT_MODE: 'cloud', PAYMENT_ALLOWED_PROVIDERS: '' },
      DOCS,
    );
    expect((await repo.snapshot(NOW)).billing).toBeNull();
  });
});
