import type { CertificateParserService } from '../domain/certificate-parser.service';
import type { CertificateHolder } from '../domain/certificate';

const PAGE_SIZE = 100;

export type HolderBackfillResult = {
  scanned: number;
  changed: number;
  unreadable: number;
  /** Rows the store could not write (no row matched): the holder was NOT changed. */
  failed: number;
};

/** One stored certificate, as far as the backfill needs to see it. */
export type StoredCertificate = {
  id: string;
  tenantId: string;
  encryptedBlob: Buffer;
  encryptedDek: Buffer;
  dekIv: Buffer;
  holder: CertificateHolder;
};

export interface HolderBackfillStore {
  /** Live (not deleted) certificates after `afterId`, in id order, across every tenant. */
  listPage(afterId: string, limit: number): Promise<StoredCertificate[]>;
  /** Writes only the holder columns of one certificate. Resolves `false` when no row was written. */
  updateHolder(
    id: string,
    tenantId: string,
    holder: CertificateHolder,
  ): Promise<boolean>;
}

export interface HolderBackfillDeps {
  store: HolderBackfillStore;
  encryptor: {
    decrypt(blob: Buffer, dek: Buffer, iv: Buffer): Promise<Buffer>;
  };
  parser: Pick<CertificateParserService, 'parseP12'>;
  log?: (line: string) => void;
}

const sameHolder = (a: CertificateHolder, b: CertificateHolder): boolean =>
  a.taxId === b.taxId && a.kind === b.kind && a.name === b.name;

/**
 * Reads the real holder (CPF or CNPJ) of every stored certificate and, with `apply`, corrects the
 * holder columns. It never touches `purpose`, so no company changes behavior. The log carries
 * counts and internal ids only: no tax id, name or password.
 */
export async function runHolderBackfill(
  opts: { apply: boolean },
  deps: HolderBackfillDeps,
): Promise<HolderBackfillResult> {
  // eslint-disable-next-line no-console
  const log = deps.log ?? ((line: string) => console.log(line));
  const result: HolderBackfillResult = {
    scanned: 0,
    changed: 0,
    unreadable: 0,
    failed: 0,
  };
  let afterId = '00000000-0000-0000-0000-000000000000';
  for (;;) {
    const page = await deps.store.listPage(afterId, PAGE_SIZE);
    for (const stored of page) {
      result.scanned++;
      let holder: CertificateHolder;
      try {
        const clear = await deps.encryptor.decrypt(
          stored.encryptedBlob,
          stored.encryptedDek,
          stored.dekIv,
        );
        const bundle = JSON.parse(clear.toString('utf8')) as {
          version?: number;
          pfx?: string;
          password?: string;
        };
        if (
          bundle.version !== 2 ||
          !bundle.pfx ||
          typeof bundle.password !== 'string'
        )
          throw new Error('unreadable bundle');
        holder = deps.parser.parseP12(
          Buffer.from(bundle.pfx, 'base64'),
          bundle.password,
        ).holder;
      } catch {
        result.unreadable++;
        log(`unreadable certificate=${stored.id}`);
        continue;
      }
      if (sameHolder(holder, stored.holder)) continue;
      result.changed++;
      const change = `certificate=${stored.id} kind=${stored.holder.kind}->${holder.kind}`;
      if (!opts.apply) {
        log(`would update ${change}`);
        continue;
      }
      if (await deps.store.updateHolder(stored.id, stored.tenantId, holder))
        log(`updated ${change}`);
      else {
        result.failed++;
        log(`failed (no row written) ${change}`);
      }
    }
    if (page.length < PAGE_SIZE) break;
    afterId = page[page.length - 1].id;
  }
  log(
    `${opts.apply ? 'applied' : 'dry run'}: scanned=${result.scanned} changed=${result.changed} unreadable=${result.unreadable} failed=${result.failed}`,
  );
  return result;
}
