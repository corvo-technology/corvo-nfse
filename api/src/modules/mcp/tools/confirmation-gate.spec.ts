import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import type { AuthContext } from '@/modules/auth/auth-context';
import type { RedisService } from '@/infra/redis/redis.service';
import { McpToolResult } from '../mcp.server';
import { previewResult } from './confirmation';
import { CONFIRMATION_POLICIES, withConfirmation } from './confirmation-gate';
import {
  canonicalJson,
  confirmationIdempotencyKey,
  ConfirmationStore,
  CONFIRMATION_TTL_SECONDS,
} from './confirmation-store';

const url =
  process.env.RATE_LIMIT_TEST_REDIS_URL ?? process.env.AUTH_TEST_REDIS_URL;
if (url && !['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname))
  throw new Error('Confirmation tests require a local Redis');
const describeRedis = url ? describe : describe.skip;

const prefix = `test-${randomUUID()}`;
const config = { get: () => prefix } as unknown as ConfigService;
const storeOn = (client: unknown) =>
  new ConfirmationStore(
    { getClient: () => client } as unknown as RedisService,
    config,
  );

const live = {
  mcpConnectionId: 'connection-1',
  activeTenantId: 'tenant-1',
  tenantId: 'tenant-1',
  executionEnvironment: 'live',
} as unknown as AuthContext;
const testEnv = {
  ...live,
  executionEnvironment: 'test',
} as unknown as AuthContext;

type Preview = { status: string; confirmation_token: string; message: string };

/** A tool that previews without `confirm` and records every execution. */
function tool(name: string, store: ConfirmationStore) {
  const executed: Record<string, unknown>[] = [];
  const handler = jest.fn(async (raw: unknown) => {
    const args = raw as Record<string, unknown>;
    if (args.confirm !== true) return previewResult({ args });
    executed.push(args);
    return { invoice_id: `invoice-${executed.length}` };
  });
  const call = withConfirmation(
    name,
    CONFIRMATION_POLICIES[name],
    store,
    handler,
  );
  return { call, executed };
}

const args = { company_id: 'c1', amount: 100 };
const confirm = (token: string, extra: object = {}) => ({
  ...args,
  ...extra,
  confirm: true,
  confirmation_token: token,
});

describeRedis('confirmation gate (real Redis)', () => {
  let client: Redis;
  let store: ConfirmationStore;
  beforeAll(async () => {
    client = new Redis(url!, { lazyConnect: true, maxRetriesPerRequest: 1 });
    await client.connect();
    store = storeOn(client);
  });
  afterAll(async () => {
    const keys = await client.keys(`${prefix}:*`);
    if (keys.length) await client.del(...keys);
    await client.quit();
  });

  const preview = async (
    target: ReturnType<typeof tool>,
    ctx = live,
  ): Promise<Preview> => (await target.call(args, ctx)) as Preview;

  it('previews with a token and executes only with it', async () => {
    const issue = tool('nfse_issue', store);
    const first = await preview(issue);
    expect(first.status).toBe('preview');
    expect(issue.executed).toHaveLength(0);

    const bare = (await issue.call(
      { ...args, confirm: true },
      live,
    )) as Preview;
    expect(bare.status).toBe('preview');
    expect(bare.message).toContain('needs the confirmation_token');
    expect(issue.executed).toHaveLength(0);

    await issue.call(confirm(first.confirmation_token), live);
    expect(issue.executed).toEqual([
      {
        ...args,
        confirm: true,
        idempotency_key: confirmationIdempotencyKey(first.confirmation_token),
      },
    ]);
  });

  it('keeps only hashes, with a ten minute life', async () => {
    const issue = tool('nfse_issue', store);
    const { confirmation_token: token } = await preview(issue);

    const keys = await client.keys(`${prefix}:*`);
    const stored = await Promise.all(keys.map((key) => client.hgetall(key)));
    expect(JSON.stringify([keys, stored])).not.toContain(token);
    for (const key of keys) {
      const ttl = await client.ttl(key);
      expect(ttl).toBeGreaterThan(0);
      expect(ttl).toBeLessThanOrEqual(CONFIRMATION_TTL_SECONDS);
    }
  });

  it('does not execute when the arguments changed after the preview', async () => {
    const issue = tool('nfse_issue', store);
    const { confirmation_token: token } = await preview(issue);

    const answer = (await issue.call(
      confirm(token, { amount: 100000 }),
      live,
    )) as Preview;

    expect(issue.executed).toHaveLength(0);
    expect(answer.status).toBe('preview');
    expect(answer.message).toContain('not issued for this exact call');
    expect(answer.confirmation_token).not.toBe(token);
    // The new token is good for what the new preview showed.
    await issue.call(
      confirm(answer.confirmation_token, { amount: 100000 }),
      live,
    );
    expect(issue.executed).toHaveLength(1);
  });

  it.each([
    ['another connection', { mcpConnectionId: 'connection-2' }],
    ['another workspace', { activeTenantId: 'tenant-2' }],
  ])('refuses a token of %s', async (_label, other) => {
    const issue = tool('nfse_issue', store);
    const { confirmation_token: token } = await preview(issue);

    const answer = (await issue.call(confirm(token), {
      ...live,
      ...other,
    })) as Preview;

    expect(answer.status).toBe('preview');
    expect(issue.executed).toHaveLength(0);
  });

  it('refuses a token of another tool or environment', async () => {
    const cancel = tool('nfse_cancel', store);
    const { confirmation_token: inTest } = await preview(cancel, testEnv);
    await cancel.call(confirm(inTest), live);
    const substitute = tool('nfse_substitute', store);
    await substitute.call(confirm(inTest), testEnv);

    expect(cancel.executed).toHaveLength(0);
    expect(substitute.executed).toHaveLength(0);
  });

  it('refuses an expired token', async () => {
    const issue = tool('nfse_issue', store);
    const { confirmation_token: token } = await preview(issue);
    const keys = await client.keys(`${prefix}:*`);
    await Promise.all(keys.map((key) => client.pexpire(key, 1)));
    await new Promise((resolve) => setTimeout(resolve, 20));

    const answer = (await issue.call(confirm(token), live)) as Preview;

    expect(answer.message).toContain('unknown or expired');
    expect(issue.executed).toHaveLength(0);
  });

  it('answers a repeated confirmation with the first result', async () => {
    const issue = tool('nfse_issue', store);
    const { confirmation_token: token } = await preview(issue);
    await issue.call(confirm(token), live);

    const again = await issue.call(confirm(token), live);

    expect(again).toEqual({
      invoice_id: 'invoice-1',
      confirmation_replayed: true,
    });
    expect(issue.executed).toHaveLength(1);
  });

  it('gives back content with images as it was', async () => {
    const content = [
      { type: 'image' as const, data: 'QUJD', mimeType: 'image/png' },
    ];
    const call = withConfirmation(
      'credits_purchase',
      CONFIRMATION_POLICIES.credits_purchase,
      store,
      async (raw) =>
        (raw as { confirm?: boolean }).confirm
          ? new McpToolResult(content)
          : previewResult({}),
    );
    const { confirmation_token: token } = (await call(args, live)) as Preview;
    await call(confirm(token), live);

    expect(await call(confirm(token), live)).toEqual(
      new McpToolResult(content),
    );
  });

  it('spends the token even when the execution fails', async () => {
    let runs = 0;
    const call = withConfirmation(
      'nfse_cancel',
      CONFIRMATION_POLICIES.nfse_cancel,
      store,
      async (raw) => {
        if (!(raw as { confirm?: boolean }).confirm) return previewResult({});
        runs += 1;
        throw new Error('boom');
      },
    );
    const { confirmation_token: token } = (await call(args, live)) as Preview;
    await expect(call(confirm(token), live)).rejects.toThrow('boom');

    const answer = (await call(confirm(token), live)) as Preview;

    expect(answer.message).toContain('already used');
    expect(runs).toBe(1);
  });

  it('lets only one of two simultaneous confirmations execute', async () => {
    const issue = tool('nfse_issue', store);
    const { confirmation_token: token } = await preview(issue);

    await Promise.all(
      Array.from({ length: 8 }, () => issue.call(confirm(token), live)),
    );

    expect(issue.executed).toHaveLength(1);
  });

  it('keeps the idempotency key the client sent, and gives one per batch item', async () => {
    const issue = tool('nfse_issue', store);
    const mine = { ...args, idempotency_key: 'order-1' };
    const { confirmation_token: token } = (await issue.call(
      mine,
      live,
    )) as Preview;
    await issue.call(
      { ...mine, confirm: true, confirmation_token: token },
      live,
    );
    expect(issue.executed[0].idempotency_key).toBe('order-1');

    const batch = tool('nfse_issue_batch', store);
    const invoices = { invoices: [{ amount: 1 }, { idempotency_key: 'row' }] };
    const second = (await batch.call(invoices, live)) as Preview;
    await batch.call(
      {
        ...invoices,
        confirm: true,
        confirmation_token: second.confirmation_token,
      },
      live,
    );
    const key = confirmationIdempotencyKey(second.confirmation_token);
    expect(batch.executed[0].invoices).toEqual([
      { amount: 1, idempotency_key: `${key}-0` },
      { idempotency_key: 'row' },
    ]);
  });

  it('runs emissions of a test connection directly', async () => {
    const handler = jest.fn(async () => ({ invoice_id: 'i' }));
    const call = withConfirmation(
      'nfse_issue',
      CONFIRMATION_POLICIES.nfse_issue,
      store,
      handler,
    );

    await expect(call(args, testEnv)).resolves.toEqual({ invoice_id: 'i' });
    expect(handler).toHaveBeenCalledWith(args, testEnv);
  });
});

describe('confirmation gate without Redis', () => {
  const down = storeOn({
    eval: () => Promise.reject(new Error('connect ECONNREFUSED')),
  });

  it('neither confirms nor previews', async () => {
    const issue = tool('nfse_issue', down);

    await expect(issue.call(confirm('cfm_any'), live)).rejects.toThrow(
      'CONFIRMATION_UNAVAILABLE',
    );
    await expect(issue.call(args, live)).rejects.toThrow(
      'CONFIRMATION_UNAVAILABLE',
    );
    expect(issue.executed).toHaveLength(0);
  });

  it('gives up on a Redis that does not answer', async () => {
    const stuck = tool(
      'nfse_cancel',
      storeOn({ eval: () => new Promise(() => undefined) }),
    );

    await expect(stuck.call(confirm('cfm_any'), live)).rejects.toThrow(
      'CONFIRMATION_UNAVAILABLE',
    );
    expect(stuck.executed).toHaveLength(0);
  });
});

describe('canonicalJson', () => {
  it('does not depend on the order of the keys', () => {
    expect(canonicalJson({ b: 1, a: { d: [1, 2], c: null } })).toBe(
      canonicalJson({ a: { c: null, d: [1, 2] }, b: 1 }),
    );
    expect(canonicalJson({ a: [1, 2] })).not.toBe(canonicalJson({ a: [2, 1] }));
  });
});
