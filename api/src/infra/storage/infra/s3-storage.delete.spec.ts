import type { ConfigService } from '@nestjs/config';
import type { S3Client } from '@aws-sdk/client-s3';
import { S3DocumentStorage } from './s3-storage';

const send = jest.fn();

jest.mock('@aws-sdk/client-s3', () => ({
  ListObjectsV2Command: jest
    .fn()
    .mockImplementation((args) => ({ __type: 'List', args })),
  DeleteObjectsCommand: jest
    .fn()
    .mockImplementation((args) => ({ __type: 'Delete', args })),
}));

type Sent = { __type: string; args: Record<string, unknown> };
const sent = () => (send.mock.calls as [Sent][]).map(([command]) => command);

describe('S3DocumentStorage.deleteDocumentFiles', () => {
  const storage = new S3DocumentStorage(
    { get: () => 'corvo-nfse' } as unknown as ConfigService,
    { send } as unknown as S3Client,
  );

  beforeEach(() => send.mockReset());

  it('deletes the NFS-e files under the key with and without the environment', async () => {
    send.mockImplementation((command: Sent) =>
      Promise.resolve(
        command.__type === 'List' &&
          command.args.Prefix === 't1/test/invoices/i1/'
          ? {
              Contents: [
                { Key: 't1/test/invoices/i1/invoice.xml' },
                { Key: 't1/test/invoices/i1/invoice.pdf' },
              ],
            }
          : {},
      ),
    );
    const deleted = await storage.deleteDocumentFiles(
      't1',
      'test',
      'nfse',
      'i1',
    );
    expect(deleted).toBe(2);
    const prefixes = sent()
      .filter((c) => c.__type === 'List')
      .map((c) => c.args.Prefix);
    expect(prefixes).toEqual(['t1/test/invoices/i1/', 't1/invoices/i1/']);
    const del = sent().filter((c) => c.__type === 'Delete');
    expect(del).toHaveLength(1);
    expect(del[0].args.Delete).toEqual({
      Objects: [
        { Key: 't1/test/invoices/i1/invoice.xml' },
        { Key: 't1/test/invoices/i1/invoice.pdf' },
      ],
      Quiet: true,
    });
  });

  it('deletes the whole NF-e folder, following the pages of the listing', async () => {
    send.mockImplementation((command: Sent) => {
      if (command.__type !== 'List') return Promise.resolve({});
      return Promise.resolve(
        command.args.ContinuationToken
          ? { Contents: [{ Key: 't1/test/nfe/d1/b.xml' }] }
          : {
              Contents: [{ Key: 't1/test/nfe/d1/a.xml' }],
              IsTruncated: true,
              NextContinuationToken: 'next',
            },
      );
    });
    const deleted = await storage.deleteDocumentFiles(
      't1',
      'test',
      'nfe',
      'd1',
    );
    expect(deleted).toBe(2);
    expect(
      sent()
        .filter((c) => c.__type === 'List')
        .map((c) => c.args.Prefix),
    ).toEqual(['t1/test/nfe/d1/', 't1/test/nfe/d1/']);
  });

  it('counts zero and sends no delete when nothing is stored', async () => {
    send.mockResolvedValue({});
    expect(await storage.deleteDocumentFiles('t1', 'test', 'nfse', 'i1')).toBe(
      0,
    );
    expect(sent().some((c) => c.__type === 'Delete')).toBe(false);
  });
});

describe('S3DocumentStorage.deleteWorkspaceFiles', () => {
  const id = '3f8b7c1e-9a2d-4e5f-8b6a-1c2d3e4f5a6b';
  const storage = new S3DocumentStorage(
    { get: () => 'corvo-nfse' } as unknown as ConfigService,
    { send } as unknown as S3Client,
  );

  beforeEach(() => send.mockReset());

  it('refuses anything that is not a whole workspace id', async () => {
    for (const bad of ['', 't1', `${id}/test`])
      await expect(storage.deleteWorkspaceFiles(bad)).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
  });

  it('lists the documents and the uploaded spreadsheets of that workspace only', async () => {
    send.mockResolvedValue({});
    await storage.deleteWorkspaceFiles(id);
    expect(sent().map((c) => c.args.Prefix)).toEqual([
      `${id}/`,
      `imports/${id}/`,
    ]);
  });

  it('fails when the storage refuses a file, so the workspace is kept', async () => {
    send.mockImplementation((command: Sent) =>
      Promise.resolve(
        command.__type === 'List'
          ? { Contents: [{ Key: `${id}/a` }] }
          : { Errors: [{ Key: `${id}/a` }] },
      ),
    );
    await expect(storage.deleteWorkspaceFiles(id)).rejects.toThrow(
      'Could not delete 1 stored files',
    );
  });
});
