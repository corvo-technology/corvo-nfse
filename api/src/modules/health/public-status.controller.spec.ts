import type { Response } from 'express';
import { cached } from './cached';
import { PublicStatusController } from './public-status.controller';

describe('PublicStatusController', () => {
  const response = () => ({ status: jest.fn() });

  it.each([
    [true, 200, 'ok'],
    [false, 503, 'error'],
  ])('answers up=%s with %i and nothing else', async (up, code, status) => {
    const controller = new PublicStatusController({
      api: () => Promise.resolve(up),
      emission: () => Promise.resolve(up),
    } as never);
    for (const route of ['api', 'emission'] as const) {
      const res = response();
      await expect(
        controller[route](res as unknown as Response),
      ).resolves.toStrictEqual({ status });
      expect(res.status).toHaveBeenCalledWith(code);
    }
  });
});

describe('cached', () => {
  afterEach(() => jest.useRealTimers());

  it('shares one load and keeps the answer for the given time', async () => {
    jest.useFakeTimers();
    const load = jest.fn().mockResolvedValue(1);
    const get = cached(15_000, load);
    await Promise.all([get(), get()]);
    jest.advanceTimersByTime(14_000);
    await get();
    expect(load).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(2_000);
    await get();
    expect(load).toHaveBeenCalledTimes(2);
  });
});
