import type {
  FiscalSituation,
  FiscalSituationQuery,
} from '@/modules/fiscal-core/domain/fiscal-situation';
import {
  ENTER_AFTER,
  LEAVE_AFTER,
  NfeSvcSwitchService,
} from './nfe-svc-switch.service';

const OK: FiscalSituation = {
  breakerOpen: false,
  authorityReachable: true,
  network: 'ok',
};
const DOWN: FiscalSituation = {
  breakerOpen: true,
  authorityReachable: false,
  network: 'ok',
};
const NOW = new Date('2026-11-26T15:00:00Z');

/** Evaluates enough minutes in a row for the hysteresis to let a change through; returns the last result. */
async function settle(
  service: NfeSvcSwitchService,
  uf: 'SP' | 'AM' | 'PE',
  tpAmb: 1 | 2,
  times = Math.max(ENTER_AFTER, LEAVE_AFTER),
) {
  let result = await service.evaluate(uf, tpAmb, NOW);
  for (let i = 1; i < times; i++)
    result = await service.evaluate(uf, tpAmb, NOW);
  return result;
}

function setup(opts: {
  mode?: 'none' | 'svc';
  situations?: Record<string, FiscalSituation>;
  up?: Record<string, boolean>;
  wins?: boolean;
  counters?: Map<string, number>;
}) {
  let mode = opts.mode ?? 'none';
  const states = {
    get: jest.fn(() =>
      Promise.resolve(
        mode === 'svc'
          ? { mode, dhCont: '2026-11-26T12:00:00-03:00', xJust: 'x' }
          : { mode, dhCont: null, xJust: null },
      ),
    ),
    enter: jest.fn(() => {
      const won = opts.wins ?? true;
      if (won) mode = 'svc';
      return Promise.resolve(won);
    }),
    exit: jest.fn(() => {
      const won = opts.wins ?? true;
      if (won) mode = 'none';
      return Promise.resolve(won);
    }),
  };
  const reader = {
    situation: jest.fn((q: FiscalSituationQuery) =>
      Promise.resolve(opts.situations?.[q.authority] ?? OK),
    ),
  };
  const status = {
    isUp: jest.fn((uf: string, tpAmb: number, tpEmis: number) =>
      Promise.resolve(opts.up?.[`${tpEmis}`] ?? true),
    ),
  };
  const announcer = {
    entered: jest.fn(() => Promise.resolve()),
    exited: jest.fn(() => Promise.resolve()),
  };
  const counters = opts.counters ?? new Map<string, number>();
  const redis = {
    incr: jest.fn((k: string) => {
      counters.set(k, (counters.get(k) ?? 0) + 1);
      return Promise.resolve(counters.get(k));
    }),
    pexpire: jest.fn(() => Promise.resolve(1)),
    del: jest.fn((...keys: string[]) => {
      keys.forEach((k) => counters.delete(k));
      return Promise.resolve(keys.length);
    }),
  };
  const service = new NfeSvcSwitchService(
    states as never,
    reader,
    status,
    announcer as never,
    redis as never,
  );
  return { service, states, reader, status, announcer, counters, redis };
}

describe('NfeSvcSwitchService', () => {
  describe('streaks kept in Redis', () => {
    it('counts minutes across workers: a second worker finishes what the first started', async () => {
      const counters = new Map<string, number>();
      const first = setup({ situations: { 'nfe-sp-2': DOWN }, counters });
      for (let i = 0; i < ENTER_AFTER - 1; i++)
        expect(await first.service.evaluate('SP', 2, NOW)).toBe('unchanged');
      const second = setup({ situations: { 'nfe-sp-2': DOWN }, counters });
      expect(await second.service.evaluate('SP', 2, NOW)).toBe('entered');
    });

    it('keeps the enter and the leave streak apart', async () => {
      const counters = new Map<string, number>();
      const t = setup({ situations: { 'nfe-sp-2': DOWN }, counters });
      await t.service.evaluate('SP', 2, NOW);
      expect([...counters.keys()]).toEqual(['nfe:svc:streak:enter:SP-2']);
    });

    it('a Redis failure never moves a UF', async () => {
      const t = setup({ situations: { 'nfe-sp-2': DOWN } });
      (t.redis.incr as jest.Mock).mockRejectedValue(new Error('redis down'));
      for (let i = 0; i < ENTER_AFTER + 2; i++)
        expect(await t.service.evaluate('SP', 2, NOW)).toBe('unchanged');
    });
  });

  describe('entering', () => {
    it('enters when only the origin is down and the SVC answers', async () => {
      const t = setup({ situations: { 'nfe-sp-2': DOWN } });
      expect(await settle(t.service, 'SP', 2)).toBe('entered');
      expect(t.states.enter).toHaveBeenCalledWith(
        'SP',
        2,
        {
          dhCont: '2026-11-26T12:00:00-03:00',
          xJust: 'SEFAZ de origem indisponivel',
        },
        NOW,
      );
      expect(t.status.isUp).toHaveBeenCalledWith('SP', 2, 6);
      expect(t.announcer.entered).toHaveBeenCalledWith({
        uf: 'SP',
        tpAmb: 2,
        authority: 'SVCAN',
        dhCont: '2026-11-26T12:00:00-03:00',
      });
    });

    it('asks the SVC-RS (tpEmis 7) for a UF served by it', async () => {
      const t = setup({ situations: { 'nfe-am-1': DOWN } });
      expect(await settle(t.service, 'AM', 1)).toBe('entered');
      expect(t.status.isUp).toHaveBeenCalledWith('AM', 1, 7);
    });

    it('does nothing while the origin looks normal', async () => {
      const t = setup({});
      expect(await settle(t.service, 'SP', 2)).toBe('unchanged');
      expect(t.states.enter).not.toHaveBeenCalled();
    });

    it.each(['gov_unreachable_from_us', 'no_internet'] as const)(
      'does nothing when our own network is the problem (%s)',
      async (network) => {
        const t = setup({
          situations: { 'nfe-sp-2': { ...DOWN, network } },
        });
        expect(await settle(t.service, 'SP', 2)).toBe('unchanged');
        expect(t.states.enter).not.toHaveBeenCalled();
        expect(t.announcer.entered).not.toHaveBeenCalled();
      },
    );

    it('does nothing when the SVC itself does not answer', async () => {
      const t = setup({
        situations: { 'nfe-sp-2': DOWN },
        up: { '6': false },
      });
      expect(await settle(t.service, 'SP', 2)).toBe('unchanged');
      expect(t.states.enter).not.toHaveBeenCalled();
    });

    it('does nothing when the breaker of the SVC is open', async () => {
      const t = setup({
        situations: { 'nfe-sp-2': DOWN, 'nfe-svcan-2': DOWN },
      });
      expect(await settle(t.service, 'SP', 2)).toBe('unchanged');
    });

    it('announces nothing when another worker already entered', async () => {
      const t = setup({ situations: { 'nfe-sp-2': DOWN }, wins: false });
      expect(await settle(t.service, 'SP', 2)).toBe('unchanged');
      expect(t.announcer.entered).not.toHaveBeenCalled();
    });
  });

  describe('leaving', () => {
    it('leaves when the origin is normal again and answers', async () => {
      const t = setup({ mode: 'svc' });
      expect(await settle(t.service, 'SP', 2)).toBe('exited');
      expect(t.status.isUp).toHaveBeenCalledWith('SP', 2, 1);
      expect(t.announcer.exited).toHaveBeenCalledWith(
        expect.objectContaining({ uf: 'SP', tpAmb: 2, authority: 'SVCAN' }),
      );
    });

    it('stays while the breaker of the origin is still open', async () => {
      const t = setup({ mode: 'svc', situations: { 'nfe-sp-2': DOWN } });
      expect(await settle(t.service, 'SP', 2)).toBe('unchanged');
      expect(t.states.exit).not.toHaveBeenCalled();
    });

    it('stays while the origin does not answer', async () => {
      const t = setup({ mode: 'svc', up: { '1': false } });
      expect(await settle(t.service, 'SP', 2)).toBe('unchanged');
    });

    it('announces the exit once even if two workers race', async () => {
      const t = setup({ mode: 'svc', wins: false });
      expect(await settle(t.service, 'SP', 2)).toBe('unchanged');
      expect(t.announcer.exited).not.toHaveBeenCalled();
    });
  });

  describe('forceExit', () => {
    it('leaves even though the origin still looks down, and says who did it', async () => {
      const t = setup({ mode: 'svc', situations: { 'nfe-sp-2': DOWN } });
      expect(await t.service.forceExit('SP', 2, 'ops@corvo.test', NOW)).toBe(
        true,
      );
      expect(t.announcer.exited).toHaveBeenCalledWith(
        expect.objectContaining({ by: 'ops@corvo.test' }),
      );
    });

    it('returns false when the UF is not in the SVC', async () => {
      const t = setup({ wins: false });
      expect(await t.service.forceExit('SP', 2, 'ops@corvo.test', NOW)).toBe(
        false,
      );
      expect(t.announcer.exited).not.toHaveBeenCalled();
    });
  });

  describe('hysteresis and unknown', () => {
    it('enters only on the third consecutive authority_down minute', async () => {
      const t = setup({ situations: { 'nfe-pe-1': DOWN } });
      expect(await t.service.evaluate('PE', 1, NOW)).toBe('unchanged');
      expect(await t.service.evaluate('PE', 1, NOW)).toBe('unchanged');
      expect(t.states.enter).not.toHaveBeenCalled();
      expect(await t.service.evaluate('PE', 1, NOW)).toBe('entered');
      expect(t.announcer.entered).toHaveBeenCalledTimes(1);
    });

    it('a single healthy minute restarts the count (a flapping probe never enters)', async () => {
      const t = setup({ situations: { 'nfe-pe-1': DOWN } });
      await t.service.evaluate('PE', 1, NOW);
      await t.service.evaluate('PE', 1, NOW);
      t.reader.situation.mockImplementation(() => Promise.resolve(OK));
      await t.service.evaluate('PE', 1, NOW);
      t.reader.situation.mockImplementation((q: FiscalSituationQuery) =>
        Promise.resolve(q.authority === 'nfe-pe-1' ? DOWN : OK),
      );
      await t.service.evaluate('PE', 1, NOW);
      await t.service.evaluate('PE', 1, NOW);
      expect(t.states.enter).not.toHaveBeenCalled();
    });

    it('leaves only after three consecutive healthy minutes; one bad minute restarts', async () => {
      const t = setup({ mode: 'svc' });
      expect(await t.service.evaluate('PE', 1, NOW)).toBe('unchanged');
      expect(await t.service.evaluate('PE', 1, NOW)).toBe('unchanged');
      t.status.isUp.mockResolvedValueOnce(false);
      expect(await t.service.evaluate('PE', 1, NOW)).toBe('unchanged');
      expect(await t.service.evaluate('PE', 1, NOW)).toBe('unchanged');
      expect(await t.service.evaluate('PE', 1, NOW)).toBe('unchanged');
      expect(await t.service.evaluate('PE', 1, NOW)).toBe('exited');
      expect(t.announcer.exited).toHaveBeenCalledTimes(1);
    });

    it('an unknown probe (never probed, no certificate) is not authority_down: never enters', async () => {
      const t = setup({
        situations: {
          'nfe-pe-1': {
            breakerOpen: false,
            authorityReachable: null,
            network: 'ok',
          },
        },
      });
      for (let i = 0; i < 10; i++) await t.service.evaluate('PE', 1, NOW);
      expect(t.states.enter).not.toHaveBeenCalled();
      expect(t.announcer.entered).not.toHaveBeenCalled();
    });

    it('an unknown origin probe does not count as healthy: stays in the SVC', async () => {
      const t = setup({ mode: 'svc', up: { '1': false } });
      for (let i = 0; i < 10; i++) await t.service.evaluate('PE', 1, NOW);
      expect(t.states.exit).not.toHaveBeenCalled();
    });

    it('clearSilently leaves with no announcement', async () => {
      const t = setup({ mode: 'svc' });
      expect(await t.service.clearSilently('PE', 1, NOW)).toBe(true);
      expect(t.announcer.exited).not.toHaveBeenCalled();
    });
  });
});
