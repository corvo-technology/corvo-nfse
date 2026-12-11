import type { A1Certificate } from 'open-nfse';
import { ParsedCertificateCache } from './parsed-certificate.cache';

const MINUTE = 60_000;

describe('ParsedCertificateCache', () => {
  let now: number;
  let parse: jest.Mock<A1Certificate, [Buffer, string]>;

  const certificate = (
    expiresInMs = 365 * 24 * 60 * MINUTE,
  ): A1Certificate => ({
    keyPem: `key-${parse.mock.calls.length}`,
    certPem: `cert-${parse.mock.calls.length}`,
    issuedOn: new Date(now - MINUTE),
    expiresOn: new Date(now + expiresInMs),
    subject: 'Empresa 11222333000181',
  });

  const build = (options: { ttlMs?: number; maxEntries?: number } = {}) =>
    new ParsedCertificateCache({ ...options, now: () => now, parse });

  beforeEach(() => {
    now = Date.parse('2026-11-28T12:00:00Z');
    parse = jest.fn<A1Certificate, [Buffer, string]>(() => certificate());
  });

  it('opens the certificate once and serves the next notes from memory', () => {
    const cache = build();
    const pfx = Buffer.from('pfx-a');

    const first = cache.get('tenant-1', pfx, 'secret');
    const second = cache.get('tenant-1', Buffer.from('pfx-a'), 'secret');

    expect(second).toBe(first);
    expect(parse).toHaveBeenCalledTimes(1);
  });

  it('opens again for a new certificate or a new password', () => {
    const cache = build();

    const old = cache.get('tenant-1', Buffer.from('pfx-a'), 'secret');
    const renewed = cache.get('tenant-1', Buffer.from('pfx-b'), 'secret');
    const otherPassword = cache.get('tenant-1', Buffer.from('pfx-a'), 'other');

    expect(parse).toHaveBeenCalledTimes(3);
    expect(renewed).not.toBe(old);
    expect(otherPassword).not.toBe(old);
  });

  it('never shares an entry between tenants', () => {
    const cache = build();
    const pfx = Buffer.from('same-bytes');

    const a = cache.get('tenant-a', pfx, 'secret');
    const b = cache.get('tenant-b', pfx, 'secret');

    expect(parse).toHaveBeenCalledTimes(2);
    expect(b).not.toBe(a);
    expect(cache.get('tenant-a', pfx, 'secret')).toBe(a);
  });

  it('forgets an entry after the time limit', () => {
    const cache = build({ ttlMs: 10 * MINUTE });
    const pfx = Buffer.from('pfx-a');

    cache.get('tenant-1', pfx, 'secret');
    now += 9 * MINUTE;
    cache.get('tenant-1', pfx, 'secret');
    expect(parse).toHaveBeenCalledTimes(1);

    now += 2 * MINUTE;
    cache.get('tenant-1', pfx, 'secret');
    expect(parse).toHaveBeenCalledTimes(2);
  });

  it('does not serve a certificate that expired meanwhile', () => {
    parse.mockImplementation(() => certificate(5 * MINUTE));
    const cache = build({ ttlMs: 60 * MINUTE });
    const pfx = Buffer.from('pfx-a');

    cache.get('tenant-1', pfx, 'secret');
    now += 6 * MINUTE;
    parse.mockImplementation(() => {
      throw new Error('certificate expired');
    });

    expect(() => cache.get('tenant-1', pfx, 'secret')).toThrow(
      'certificate expired',
    );
    expect(cache.size).toBe(0);
  });

  it('keeps at most the limit and drops the least recently used first', () => {
    const cache = build({ maxEntries: 2 });
    const [a, b, c] = ['a', 'b', 'c'].map((name) => Buffer.from(`pfx-${name}`));

    cache.get('t', a, 'x');
    cache.get('t', b, 'x');
    cache.get('t', a, 'x'); // a is now newer than b
    cache.get('t', c, 'x'); // evicts b
    expect(cache.size).toBe(2);
    expect(parse).toHaveBeenCalledTimes(3);

    cache.get('t', a, 'x');
    expect(parse).toHaveBeenCalledTimes(3);
    cache.get('t', b, 'x');
    expect(parse).toHaveBeenCalledTimes(4);
  });

  it('does not remember a certificate that failed to open (wrong password)', () => {
    const cache = build();
    parse.mockImplementationOnce(() => {
      throw new Error('wrong password');
    });

    expect(() => cache.get('t', Buffer.from('pfx-a'), 'bad')).toThrow(
      'wrong password',
    );
    expect(cache.size).toBe(0);
    expect(() => cache.get('t', Buffer.from('pfx-a'), 'good')).not.toThrow();
  });

  it('gives the client a provider that opens through the cache and rejects like parsePfx', async () => {
    const cache = build();
    const provider = cache.provider('t', Buffer.from('pfx-a'), 'secret');

    const [first, second] = await Promise.all([
      provider.load(),
      cache.provider('t', Buffer.from('pfx-a'), 'secret').load(),
    ]);
    expect(second).toBe(first);
    expect(parse).toHaveBeenCalledTimes(1);

    parse.mockImplementationOnce(() => {
      throw new Error('boom');
    });
    await expect(
      cache.provider('t', Buffer.from('pfx-z'), 'secret').load(),
    ).rejects.toThrow('boom');
  });

  it('clear empties the cache', () => {
    const cache = build();
    cache.get('t', Buffer.from('pfx-a'), 'x');
    cache.clear();
    expect(cache.size).toBe(0);
  });
});
