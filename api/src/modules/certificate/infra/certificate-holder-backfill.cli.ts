import 'dotenv/config';
import type { DataSource } from 'typeorm';
import {
  runAsSystem,
  runWithTenant,
} from '@/infra/persistence/typeorm/tenant-context.storage';
import { CertificateParserService } from '../domain/certificate-parser.service';
import type { CertificateHolder } from '../domain/certificate';
import {
  runHolderBackfill,
  type HolderBackfillStore,
  type StoredCertificate,
} from '../jobs/certificate-holder-backfill';
import { CertificateEncryptor } from './aes-encryptor';
import { CertificateOrmEntity } from './certificate.orm-entity';

/** Reads every tenant (system context) and writes each row under its own tenant. */
export class TypeOrmHolderBackfillStore implements HolderBackfillStore {
  constructor(private readonly db: DataSource) {}

  async listPage(afterId: string, limit: number): Promise<StoredCertificate[]> {
    return runAsSystem('certificate-holder-backfill', async () => {
      const rows = await this.db
        .getRepository(CertificateOrmEntity)
        .createQueryBuilder('cert')
        .where('cert.deleted_at IS NULL AND cert.id > :afterId', { afterId })
        .orderBy('cert.id', 'ASC')
        .take(limit)
        .getMany();
      return rows.map((row) => ({
        id: row.id,
        tenantId: row.tenantId,
        encryptedBlob: row.encryptedBlob,
        encryptedDek: row.encryptedDek,
        dekIv: row.dekIv,
        holder: {
          taxId: row.holderTaxId ?? null,
          kind: row.holderKind as CertificateHolder['kind'],
          name: row.holderName ?? '',
        },
      }));
    });
  }

  async updateHolder(
    id: string,
    tenantId: string,
    holder: CertificateHolder,
  ): Promise<void> {
    await runWithTenant(tenantId, async () => {
      await this.db
        .getRepository(CertificateOrmEntity)
        .createQueryBuilder()
        .update()
        .set({
          holderTaxId: holder.taxId,
          holderKind: holder.kind,
          holderName: holder.name || null,
        })
        .where('id = :id AND tenant_id = :tenantId', { id, tenantId })
        .execute();
    });
  }
}

/** `yarn certificates:backfill-holder` is a dry run; add `--apply` to write. */
async function main(): Promise<void> {
  // Loaded only here: it reads the database settings from the environment as soon as it is imported.
  /* eslint-disable @typescript-eslint/no-require-imports */
  const dataSource = (
    require('../../../infra/database/data-source') as {
      default: DataSource;
    }
  ).default;
  /* eslint-enable @typescript-eslint/no-require-imports */
  await dataSource.initialize();
  try {
    await runHolderBackfill(
      { apply: process.argv.includes('--apply') },
      {
        store: new TypeOrmHolderBackfillStore(dataSource),
        encryptor: new CertificateEncryptor(),
        parser: new CertificateParserService(),
      },
    );
  } finally {
    await dataSource.destroy();
  }
}

if (require.main === module) {
  main().catch((error: unknown) => {
    // eslint-disable-next-line no-console
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
