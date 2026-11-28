import type { Response } from 'express';
import { DownloadPageController } from './http/download-page.controller';
import type { DownloadPageService } from './download-page.service';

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
  it('sends the old page address of an e-mail already sent to the PDF', () => {
    const res = response();
    build({}).page('tok', res as unknown as Response);
    expect(res.statusCode).toBe(302);
    expect(res.location).toBe('/d/tok/pdf');
    expect(res.headers['X-Robots-Tag']).toBe('noindex, nofollow');
    expect(res.headers['Referrer-Policy']).toBe('no-referrer');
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

  it('answers 410 for a cancelled note and 404 for a bad token, with the safe headers', async () => {
    const closed = response();
    await build({ fileUrl: jest.fn().mockResolvedValue('closed') }).pdf(
      'tok',
      closed as unknown as Response,
    );
    expect(closed.statusCode).toBe(410);
    expect(closed.body).toBe('Esta nota foi cancelada.');
    expect(closed.headers['Cache-Control']).toBe('no-store');
    expect(closed.headers['X-Robots-Tag']).toBe('noindex, nofollow');
    expect(closed.headers['Referrer-Policy']).toBe('no-referrer');
    expect(closed.headers['Content-Security-Policy']).toContain(
      "default-src 'none'",
    );
    const missing = response();
    await build({ fileUrl: jest.fn().mockResolvedValue('not-found') }).xml(
      'tok',
      missing as unknown as Response,
    );
    expect(missing.statusCode).toBe(404);
    expect(missing.body).toBe('Link inválido ou substituído.');
  });

  it('answers 503 with a short message, not a stack trace, when the file cannot be reached', async () => {
    const res = response();
    await build({
      fileUrl: jest.fn().mockRejectedValue(new Error('S3 down')),
    }).pdf('tok', res as unknown as Response);
    expect(res.statusCode).toBe(503);
    expect(String(res.body)).toContain('Arquivo indisponível');
    expect(String(res.body)).not.toContain('S3 down');
  });
});
