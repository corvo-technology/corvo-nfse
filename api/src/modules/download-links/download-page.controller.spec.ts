import type { Response } from 'express';
import { DownloadPageController } from './http/download-page.controller';
import type { DownloadPageService } from './download-page.service';
import type { DownloadView } from './http/download-page.html';

const view: DownloadView = {
  kind: 'nfe',
  issuer: 'Acme',
  number: '7',
  amount: 'R$ 10,00',
  issueDate: '28/11/2026',
  state: 'available',
  isTest: false,
};

interface FakeResponse {
  headers: Record<string, string>;
  statusCode: number;
  body: unknown;
  location: string | undefined;
  setHeader: (name: string, value: string) => void;
  status: (code: number) => FakeResponse;
  send: (body: unknown) => void;
  redirect: (code: number, to: string) => void;
}

function response(): FakeResponse {
  const res: FakeResponse = {
    headers: {},
    statusCode: 200,
    body: undefined,
    location: undefined,
    setHeader: (name, value) => {
      res.headers[name] = value;
    },
    status: (code) => {
      res.statusCode = code;
      return res;
    },
    send: (body) => {
      res.body = body;
    },
    redirect: (code, to) => {
      res.statusCode = code;
      res.location = to;
    },
  };
  return res;
}

function build(pages: Partial<Record<keyof DownloadPageService, jest.Mock>>) {
  return new DownloadPageController(pages as unknown as DownloadPageService);
}

describe('DownloadPageController', () => {
  it('serves the page with the headers of a private, unindexed page', async () => {
    const res = response();
    const html = await build({ view: jest.fn().mockResolvedValue(view) }).page(
      'tok',
      res as unknown as Response,
    );
    expect(html).toContain('NF-e nº 7');
    expect(res.headers['X-Robots-Tag']).toBe('noindex, nofollow');
    expect(res.headers['Cache-Control']).toBe('no-store');
    expect(res.headers['Content-Security-Policy']).toContain(
      "default-src 'none'",
    );
    expect(res.headers['Content-Type']).toContain('text/html');
    expect(res.statusCode).toBe(200);
  });

  it('answers 404 with the invalid-link page for an unknown or replaced token', async () => {
    const res = response();
    const html = await build({ view: jest.fn().mockResolvedValue(null) }).page(
      'tok',
      res as unknown as Response,
    );
    expect(html).toContain('Link inválido ou substituído');
    expect(res.statusCode).toBe(404);
  });

  it('redirects a file to the short-lived signed address', async () => {
    const res = response();
    const fileUrl = jest
      .fn()
      .mockResolvedValue({ url: 'https://s3.test/x.pdf?sig=1' });
    await build({ fileUrl }).pdf('tok', res as unknown as Response);
    expect(fileUrl).toHaveBeenCalledWith('tok', 'pdf');
    expect(res.statusCode).toBe(302);
    expect(res.location).toBe('https://s3.test/x.pdf?sig=1');
    expect(res.headers['Cache-Control']).toBe('no-store');
  });

  it('asks for the XML on the xml route', async () => {
    const res = response();
    const fileUrl = jest
      .fn()
      .mockResolvedValue({ url: 'https://s3.test/x.xml' });
    await build({ fileUrl }).xml('tok', res as unknown as Response);
    expect(fileUrl).toHaveBeenCalledWith('tok', 'xml');
  });

  it('sends a closed (cancelled) note back to its page and a bad token to 404', async () => {
    const closed = response();
    await build({ fileUrl: jest.fn().mockResolvedValue('closed') }).pdf(
      'tok',
      closed as unknown as Response,
    );
    expect(closed.location).toBe('/d/tok');
    const missing = response();
    await build({ fileUrl: jest.fn().mockResolvedValue('not-found') }).xml(
      'tok',
      missing as unknown as Response,
    );
    expect(missing.statusCode).toBe(404);
    expect(String(missing.body)).toContain('Link inválido ou substituído');
  });

  it('shows an unavailable page, not a stack trace, when the file cannot be reached', async () => {
    const res = response();
    await build({
      fileUrl: jest.fn().mockRejectedValue(new Error('S3 down')),
    }).pdf('tok', res as unknown as Response);
    expect(res.statusCode).toBe(503);
    expect(String(res.body)).toContain('Arquivo indisponível');
    expect(String(res.body)).not.toContain('S3 down');
  });
});
