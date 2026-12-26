import { ConfigService } from '@nestjs/config';
import { PermanentEmailError } from './email-provider';
import { GraphEmailProvider, parseFromHeader } from './graph-email.provider';

describe('GraphEmailProvider', () => {
  const settings = {
    GRAPH_TENANT_ID: 'tenant-fixture',
    GRAPH_CLIENT_ID: 'client-fixture',
    GRAPH_CLIENT_SECRET: 'secret-fixture',
    GRAPH_SENDER: 'sender@example.test',
    EMAIL_FROM: 'Corvo <sender@example.test>',
  };
  const message = {
    to: ['recipient@example.test'],
    subject: 'Your document',
    html: '<p>Document</p>',
  };
  const fetchMock = jest.fn<Promise<Response>, [string, RequestInit]>();
  const originalFetch = global.fetch;

  function provider(overrides: Record<string, string> = {}) {
    return new GraphEmailProvider(
      new ConfigService({ ...settings, ...overrides }),
    );
  }
  const tokenResponse = () =>
    Response.json({ access_token: 'token-1', expires_in: 3600 });
  const accepted = () => new Response(null, { status: 202 });
  const calls = (fragment: string): Array<[string, RequestInit]> =>
    fetchMock.mock.calls.filter(([url]) => url.includes(fragment));
  type Sent = {
    message: {
      from: { emailAddress: Record<string, string> };
      replyTo?: unknown;
      internetMessageHeaders?: unknown;
      attachments?: unknown;
    };
  };
  const sentBody = (index = 0): Sent =>
    JSON.parse(calls('/sendMail')[index][1].body as string) as Sent;
  const authorization = (index: number) =>
    (calls('/sendMail')[index][1].headers as Record<string, string>)
      .Authorization;

  beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock;
  });
  afterAll(() => {
    global.fetch = originalFetch;
  });

  it('requires the four Graph settings', () => {
    expect(() => provider({ GRAPH_CLIENT_SECRET: '' })).toThrow(
      'GRAPH_CLIENT_SECRET',
    );
  });

  it('gets a client credentials token and sends from the sender mailbox', async () => {
    fetchMock.mockResolvedValueOnce(tokenResponse());
    fetchMock.mockResolvedValueOnce(accepted());
    await expect(
      provider().send({ ...message, idempotencyKey: 'nfse-1' }),
    ).resolves.toEqual({ id: 'nfse-1' });

    const [tokenUrl, tokenInit] = calls('/oauth2/v2.0/token')[0];
    expect(tokenUrl).toBe(
      'https://login.microsoftonline.com/tenant-fixture/oauth2/v2.0/token',
    );
    const form = tokenInit.body as URLSearchParams;
    expect(Object.fromEntries(form)).toEqual({
      client_id: 'client-fixture',
      client_secret: 'secret-fixture',
      scope: 'https://graph.microsoft.com/.default',
      grant_type: 'client_credentials',
    });

    const [sendUrl] = calls('/sendMail')[0];
    expect(sendUrl).toBe(
      'https://graph.microsoft.com/v1.0/users/sender%40example.test/sendMail',
    );
    expect(authorization(0)).toBe('Bearer token-1');
    expect(sentBody()).toEqual({
      saveToSentItems: false,
      message: {
        subject: 'Your document',
        body: { contentType: 'HTML', content: '<p>Document</p>' },
        from: {
          emailAddress: { address: 'sender@example.test', name: 'Corvo' },
        },
        toRecipients: [{ emailAddress: { address: 'recipient@example.test' } }],
      },
    });
  });

  it('reuses the cached token', async () => {
    fetchMock
      .mockResolvedValueOnce(tokenResponse())
      .mockResolvedValueOnce(accepted())
      .mockResolvedValueOnce(accepted());
    const sender = provider();
    await sender.send(message);
    await sender.send(message);
    expect(calls('/oauth2/v2.0/token')).toHaveLength(1);
    expect(calls('/sendMail')).toHaveLength(2);
  });

  it('keeps the company name, reply-to, X- headers and attachment bytes', async () => {
    fetchMock.mockResolvedValueOnce(tokenResponse());
    fetchMock.mockResolvedValueOnce(accepted());
    await provider().send({
      ...message,
      fromName: 'Example Company',
      replyTo: 'reply@example.test',
      headers: {
        'X-Corvo-Invoice': '42',
        'List-Unsubscribe': '<https://example.test/leave>',
      },
      attachments: [
        {
          filename: 'invoice.xml',
          content: 'PHhtbC8+',
          contentType: 'application/xml',
        },
        {
          filename: 'invoice.pdf',
          content: Buffer.from('%PDF'),
          contentType: 'application/pdf',
        },
      ],
    });
    const sent = sentBody().message;
    expect(sent.from).toEqual({
      emailAddress: { address: 'sender@example.test', name: 'Example Company' },
    });
    expect(sent.replyTo).toEqual([
      { emailAddress: { address: 'reply@example.test' } },
    ]);
    expect(sent.internetMessageHeaders).toEqual([
      { name: 'X-Corvo-Invoice', value: '42' },
    ]);
    expect(sent.attachments).toEqual([
      {
        '@odata.type': '#microsoft.graph.fileAttachment',
        name: 'invoice.xml',
        contentType: 'application/xml',
        contentBytes: 'PHhtbC8+',
      },
      {
        '@odata.type': '#microsoft.graph.fileAttachment',
        name: 'invoice.pdf',
        contentType: 'application/pdf',
        contentBytes: Buffer.from('%PDF').toString('base64'),
      },
    ]);
  });

  it('sends a foreign From address as reply-to, from the sender mailbox', async () => {
    fetchMock.mockResolvedValueOnce(tokenResponse());
    fetchMock.mockResolvedValueOnce(accepted());
    await provider().send({ ...message, from: 'Pedro <pedro@other.test>' });
    const sent = sentBody().message;
    expect(sent.from.emailAddress).toEqual({
      address: 'sender@example.test',
      name: 'Pedro',
    });
    expect(sent.replyTo).toEqual([
      { emailAddress: { address: 'pedro@other.test' } },
    ]);
  });

  it('drops the cached token and retries once on 401', async () => {
    fetchMock
      .mockResolvedValueOnce(tokenResponse())
      .mockResolvedValueOnce(new Response('{}', { status: 401 }))
      .mockResolvedValueOnce(
        Response.json({ access_token: 'token-2', expires_in: 3600 }),
      )
      .mockResolvedValueOnce(accepted());
    await expect(provider().send(message)).resolves.toHaveProperty('id');
    expect(calls('/oauth2/v2.0/token')).toHaveLength(2);
    expect(authorization(1)).toBe('Bearer token-2');
  });

  it('treats a 400 as permanent and a 429/5xx as retryable, with no response text', async () => {
    fetchMock.mockResolvedValueOnce(tokenResponse()).mockResolvedValueOnce(
      Response.json(
        {
          error: {
            code: 'ErrorInvalidRecipients',
            message: 'recipient@example.test is invalid',
          },
        },
        { status: 400 },
      ),
    );
    const sender = provider();
    const permanent = await sender.send(message).catch((e: Error) => e);
    expect(permanent).toBeInstanceOf(PermanentEmailError);
    expect((permanent as Error).message).toBe(
      'Microsoft Graph sendMail failed (400 ErrorInvalidRecipients)',
    );
    expect((permanent as Error).message).not.toContain('recipient@');

    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 429 }));
    const retryable = await sender.send(message).catch((e: Error) => e);
    expect(retryable).not.toBeInstanceOf(PermanentEmailError);
    expect((retryable as Error).message).toBe(
      'Microsoft Graph sendMail failed (429)',
    );
  });

  it('reports a token failure with the Entra error code only', async () => {
    fetchMock.mockResolvedValueOnce(
      Response.json(
        {
          error: 'invalid_client',
          error_description: 'secret-fixture rejected',
        },
        { status: 401 },
      ),
    );
    const error = await provider()
      .send(message)
      .catch((e: Error) => e);
    expect((error as Error).message).toBe(
      'Microsoft Graph token request failed (401 invalid_client)',
    );
    expect((error as Error).message).not.toContain('secret-fixture');
  });
});

describe('parseFromHeader', () => {
  it.each([
    [
      'Corvo <noreply@corvo.tech>',
      { name: 'Corvo', address: 'noreply@corvo.tech' },
    ],
    ['"Acme, Inc." <a@b.test>', { name: 'Acme, Inc.', address: 'a@b.test' }],
    ['a@b.test', { address: 'a@b.test' }],
  ])('parses %s', (value, expected) => {
    expect(parseFromHeader(value)).toEqual(expected);
  });
});
