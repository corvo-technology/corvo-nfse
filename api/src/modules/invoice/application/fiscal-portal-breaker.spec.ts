import { HttpStatusError, NetworkError, ServerError } from 'open-nfse';
import {
  FiscalPortalBreaker,
  isCertificateFailure,
  isPortalOutage,
  PortalUnavailableError,
} from './fiscal-portal-breaker';

/** The few Redis commands the breaker uses, with expiry, in memory. */
class MemoryRedis {
  private values = new Map<string, { value: string; expiresAt?: number }>();
  now = () => Date.now();
  private live(key: string) {
    const entry = this.values.get(key);
    if (entry?.expiresAt !== undefined && entry.expiresAt <= this.now()) {
      this.values.delete(key);
      return undefined;
    }
    return entry;
  }
  get = async (key: string) => this.live(key)?.value ?? null;
  mget = async (...keys: string[]) =>
    keys.map((k) => this.live(k)?.value ?? null);
  incr = async (key: string) => {
    const next = Number(this.live(key)?.value ?? 0) + 1;
    this.values.set(key, { ...this.values.get(key), value: String(next) });
    return next;
  };
  pexpire = async (key: string, ms: number) => {
    const entry = this.live(key);
    if (entry) entry.expiresAt = this.now() + ms;
    return entry ? 1 : 0;
  };
  set = async (
    key: string,
    value: string,
    _px: 'PX',
    ms: number,
    nx?: 'NX',
  ) => {
    if (nx && this.live(key)) return null;
    this.values.set(key, { value, expiresAt: this.now() + ms });
    return 'OK';
  };
  sets = new Map<string, Set<string>>();
  sadd = async (key: string, member: string) => {
    const set = this.sets.get(key) ?? new Set<string>();
    set.add(member);
    this.sets.set(key, set);
    return 1;
  };
  scard = async (key: string) => this.sets.get(key)?.size ?? 0;
  del = async (...keys: string[]) => {
    keys.forEach((k) => {
      this.values.delete(k);
      this.sets.delete(k);
    });
    return keys.length;
  };
  multi = () => {
    const queued: (() => Promise<unknown>)[] = [];
    const chain = {
      set: (...args: Parameters<MemoryRedis['set']>) => {
        queued.push(() => this.set(...args));
        return chain;
      },
      pexpire: (key: string, ms: number) => {
        queued.push(() => this.pexpire(key, ms));
        return chain;
      },
      exec: async () => {
        for (const run of queued) await run();
        return [];
      },
    };
    return chain;
  };
}

describe('FiscalPortalBreaker', () => {
  let clock: number;
  let redis: MemoryRedis;
  let breaker: FiscalPortalBreaker;

  beforeEach(() => {
    clock = Date.UTC(2026, 10, 8, 12);
    jest.spyOn(Date, 'now').mockImplementation(() => clock);
    redis = new MemoryRedis();
    breaker = new FiscalPortalBreaker(
      redis as never,
      {
        get: () => ({
          breakerThreshold: 3,
          breakerCooldownMs: 60_000,
          breakerMinTenants: 1,
        }),
      } as never,
    );
  });
  afterEach(() => jest.restoreAllMocks());

  const failTimes = async (n: number) => {
    for (let i = 0; i < n; i++) await breaker.recordFailure('live');
  };

  it('keeps calling the portal below the threshold', async () => {
    await failTimes(2);
    await expect(breaker.assertAvailable('live')).resolves.toBeUndefined();
    expect((await breaker.status('live')).available).toBe(true);
  });

  it('pauses after the threshold and reports since and retryAt', async () => {
    await failTimes(3);
    await expect(breaker.assertAvailable('live')).rejects.toBeInstanceOf(
      PortalUnavailableError,
    );
    const status = await breaker.status('live');
    expect(status).toMatchObject({ available: false, environment: 'live' });
    expect(status.since?.getTime()).toBe(clock);
    expect(status.retryAt?.getTime()).toBe(clock + 60_000);
  });

  it('lets one trial through after the cooldown and stays down until it succeeds', async () => {
    await failTimes(3);
    clock += 60_001;
    await expect(breaker.assertAvailable('live')).resolves.toBeUndefined();
    expect((await breaker.status('live')).available).toBe(false);

    await breaker.recordFailure('live');
    await expect(breaker.assertAvailable('live')).rejects.toBeInstanceOf(
      PortalUnavailableError,
    );

    clock += 60_001;
    await breaker.recordSuccess('live');
    expect(await breaker.status('live')).toEqual({
      environment: 'live',
      available: true,
      since: null,
      retryAt: null,
    });
  });

  it('counts unanswered calls of the last minutes and forgets them after a success', async () => {
    await failTimes(2);
    clock += 3 * 60_000;
    await failTimes(1);
    expect(await breaker.recentFailures('live', 10 * 60_000)).toBe(3);
    expect(await breaker.recentFailures('live', 2 * 60_000)).toBe(1);
    expect(await breaker.recentFailures('test', 10 * 60_000)).toBe(0);
    clock += 12 * 60_000;
    expect(await breaker.recentFailures('live', 10 * 60_000)).toBe(0);
    await failTimes(1);
    await breaker.recordSuccess('live');
    expect(await breaker.recentFailures('live', 10 * 60_000)).toBe(0);
  });

  it('keeps the test and live portals apart', async () => {
    await failTimes(3);
    await expect(breaker.assertAvailable('test')).resolves.toBeUndefined();
  });

  it('a success resets the count of failures in a row', async () => {
    await failTimes(2);
    await breaker.recordSuccess('live');
    await failTimes(2);
    await expect(breaker.assertAvailable('live')).resolves.toBeUndefined();
  });

  it('a single failure hours later does not bring back the start time of an old outage', async () => {
    await failTimes(3);
    const old = (await breaker.status('live')).since?.getTime();
    clock += 7 * 60 * 60_000;
    await failTimes(1);
    const status = await breaker.status('live');
    expect(status.available).toBe(true);
    expect(status.since).toBeNull();
    expect(old).toBeLessThan(clock);
  });

  it('the banner goes away on its own when no call tries the portal again', async () => {
    await failTimes(3);
    clock += 2 * 60_000 + 1;
    expect((await breaker.status('live')).available).toBe(true);
  });

  describe('several tenants', () => {
    const shared = () =>
      new FiscalPortalBreaker(
        redis as never,
        {
          get: () => ({
            breakerThreshold: 3,
            breakerCooldownMs: 60_000,
            breakerMinTenants: 2,
          }),
        } as never,
      );

    it('one tenant failing again and again never opens the breaker', async () => {
      breaker = shared();
      for (let i = 0; i < 10; i++)
        await breaker.recordFailure('live', undefined, 'tenant-a');
      expect((await breaker.status('live')).available).toBe(true);
      expect(await breaker.failingTenants('live')).toBe(1);
    });

    it('opens once a second tenant fails too', async () => {
      breaker = shared();
      for (let i = 0; i < 3; i++)
        await breaker.recordFailure('live', undefined, 'tenant-a');
      await breaker.recordFailure('live', undefined, 'tenant-b');
      expect((await breaker.status('live')).available).toBe(false);
      expect(await breaker.failingTenants('live')).toBe(2);
    });

    it('a refused client certificate counts for the company, not for the portal', async () => {
      breaker = shared();
      const refused = Object.assign(new Error('write EPROTO'), {
        code: 'ERR_SSL_TLSV1_ALERT_UNKNOWN_CA',
      });
      for (let i = 0; i < 6; i++) {
        await breaker.recordOutage(refused, 'live', 'tenant-a');
        await breaker.recordOutage(refused, 'live', 'tenant-b');
      }
      expect((await breaker.status('live')).available).toBe(true);
      expect(await breaker.recentFailures('live', 10 * 60_000)).toBe(0);
    });

    it('a gateway outcome marked as tenant fault is not counted either', async () => {
      breaker = shared();
      for (const tenant of ['a', 'b', 'c'])
        await breaker.recordCommunication(
          { kind: 'unavailable', tenantFault: true },
          'live',
          'nfe-sp-2',
          tenant,
        );
      expect((await breaker.status('live', 'nfe-sp-2')).available).toBe(true);
    });
  });

  it('recognizes TLS alerts caused by the client certificate', () => {
    expect(
      isCertificateFailure(
        new NetworkError('x', {
          cause: Object.assign(new Error('tlsv1 alert unknown ca'), {
            code: 'ERR_SSL_TLSV1_ALERT_UNKNOWN_CA',
          }),
        }),
      ),
    ).toBe(true);
    expect(isCertificateFailure(new Error('ECONNREFUSED'))).toBe(false);
    expect(isCertificateFailure(new ServerError(502, ''))).toBe(false);
  });

  it('only a real non-answer counts as an outage', () => {
    expect(isPortalOutage(new NetworkError('down'))).toBe(true);
    expect(isPortalOutage(new ServerError(502, ''))).toBe(true);
    expect(isPortalOutage(new HttpStatusError(400, ''))).toBe(false);
    expect(isPortalOutage(new Error('our bug'))).toBe(false);
  });
});
