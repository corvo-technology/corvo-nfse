import { Logger } from '@nestjs/common';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { IBPT_FIXTURE_SP, writeIbptFixture } from '../../testing/ibpt-fixture';
import { IbptTable } from './ibpt-table';

describe('IbptTable', () => {
  it('reads the table of the UF and answers the rates of the NCM', async () => {
    const table = new IbptTable(writeIbptFixture());
    expect(await table.lookup('SP', '61091000')).toEqual({
      status: 'found',
      version: 'TEST.1',
      validTo: '2026-12-31',
      rates: {
        nationalFederal: '10.00',
        importedFederal: '20.00',
        state: '18.00',
        municipal: '0.00',
      },
    });
  });

  it('takes the UF in any case', async () => {
    const table = new IbptTable(writeIbptFixture());
    expect((await table.lookup('sp', '61091000')).status).toBe('found');
  });

  it('answers ncm_not_found (with the version) for an NCM the table does not have', async () => {
    const table = new IbptTable(writeIbptFixture());
    expect(await table.lookup('SP', '99999999')).toEqual({
      status: 'ncm_not_found',
      version: 'TEST.1',
    });
    // A service row and an "ex" row are not a product.
    expect((await table.lookup('SP', '01012100')).status).toBe('ncm_not_found');
  });

  it('answers unavailable for a UF with no file, an empty folder or a folder that does not exist', async () => {
    const table = new IbptTable(writeIbptFixture());
    expect(await table.lookup('RJ', '61091000')).toEqual({
      status: 'unavailable',
    });
    expect(
      await new IbptTable(mkdtempSync(join(tmpdir(), 'ibpt-empty-'))).lookup(
        'SP',
        '61091000',
      ),
    ).toEqual({ status: 'unavailable' });
    expect(
      await new IbptTable('/does/not/exist').lookup('SP', '61091000'),
    ).toEqual({ status: 'unavailable' });
  });

  it('does not let a UF with strange characters reach the file system', async () => {
    const table = new IbptTable(writeIbptFixture());
    expect(await table.lookup('../x', '61091000')).toEqual({
      status: 'unavailable',
    });
  });

  it('answers unavailable (and does not throw) for a file that is not a table', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ibpt-bad-'));
    writeFileSync(join(dir, 'ibpt-SP.json.gz'), 'not gzip');
    const logged = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    expect(await new IbptTable(dir).lookup('SP', '61091000')).toEqual({
      status: 'unavailable',
    });
    expect(logged).toHaveBeenCalled();
    logged.mockRestore();
  });

  it('loads a UF once, on the first lookup, and keeps it in memory', async () => {
    const dir = writeIbptFixture();
    const table = new IbptTable(dir);
    expect((await table.lookup('SP', '61091000')).status).toBe('found');
    // The file is gone, the answer comes from memory.
    writeFileSync(join(dir, 'ibpt-SP.json.gz'), 'gone');
    expect((await table.lookup('SP', '21069090')).status).toBe('found');
    expect(IBPT_FIXTURE_SP.rows).toHaveLength(4);
  });

  describe('onModuleInit', () => {
    const spyWarn = () =>
      jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

    it('warns when the folder has no table', async () => {
      const warn = spyWarn();
      await new IbptTable(
        mkdtempSync(join(tmpdir(), 'ibpt-empty-')),
      ).onModuleInit();
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('No IBPT table'),
      );
      warn.mockRestore();
    });

    it('warns when the folder does not exist', async () => {
      const warn = spyWarn();
      await new IbptTable(join(tmpdir(), 'ibpt-nao-existe')).onModuleInit();
      expect(warn).toHaveBeenCalledTimes(1);
      warn.mockRestore();
    });

    it('stays quiet when there is a table', async () => {
      const warn = spyWarn();
      await new IbptTable(writeIbptFixture()).onModuleInit();
      expect(warn).not.toHaveBeenCalled();
      warn.mockRestore();
    });
  });

  it('reads the folder of IBPT_DATA_DIR when none is given', async () => {
    const dir = writeIbptFixture();
    process.env.IBPT_DATA_DIR = dir;
    try {
      expect((await new IbptTable().lookup('SP', '61091000')).status).toBe(
        'found',
      );
    } finally {
      delete process.env.IBPT_DATA_DIR;
    }
  });
});
