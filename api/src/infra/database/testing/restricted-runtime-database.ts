import { randomBytes, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { DataSource } from 'typeorm';
import { createTypeOrmOptions } from '../typeorm.options';
import { installRlsConnectionScope } from '../rls-connection-scope';
import { RlsConnectionScopeService } from '../rls-connection-scope.service';

export type RestrictedRuntimeDatabase = {
  /** Owner connection: runs the migrations and seeds data. */
  admin: DataSource;
  /** A role without BYPASSRLS, as the application runs in production. */
  runtime: DataSource;
  schema: string;
  table: (name: string) => string;
  close: () => Promise<void>;
};

/** The local `_test` database URL, or undefined when the integration tests are not enabled. */
export function localTestDatabaseUrl(): string | undefined {
  const url = process.env.MIGRATION_TEST_DATABASE_URL;
  if (
    url &&
    (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname) ||
      !new URL(url).pathname.endsWith('_test'))
  )
    throw new Error('Integration tests require a local _test database');
  return url;
}

/**
 * A scratch schema with every migration applied, plus a connection whose role is subject to
 * row-level security. Use `runWithTenant` around queries made through `runtime`.
 */
export async function createRestrictedRuntimeDatabase(
  url: string,
  prefix: string,
): Promise<RestrictedRuntimeDatabase> {
  const schema = `${prefix}_${randomUUID().replaceAll('-', '')}`;
  const role = `${schema}_runtime`;
  const admin = new DataSource(
    createTypeOrmOptions({ url, schema, ssl: false, logging: false }),
  );
  await admin.initialize();
  await admin.query(`CREATE SCHEMA "${schema}"`);
  await admin.runMigrations();
  const password = randomBytes(24).toString('hex');
  await admin.query(
    `CREATE ROLE "${role}" LOGIN PASSWORD '${password}' NOSUPERUSER NOBYPASSRLS NOINHERIT`,
  );
  const [owner]: Array<{ role: string }> = await admin.query(
    'SELECT current_user AS role',
  );
  execFileSync(
    'psql',
    [
      url,
      '-w',
      '-v',
      `runtime_role=${role}`,
      '-v',
      `migration_role=${owner.role}`,
      '-v',
      `app_schema=${schema}`,
      '-f',
      resolve(process.cwd(), 'scripts/provision-runtime-role.sql'),
    ],
    { stdio: 'pipe' },
  );
  const runtimeUrl = new URL(url);
  runtimeUrl.username = role;
  runtimeUrl.password = password;
  const options = createTypeOrmOptions({
    url: runtimeUrl.toString(),
    schema,
    ssl: false,
    logging: false,
  });
  const extra = options.extra as Record<string, unknown> | undefined;
  const runtime = new DataSource({
    ...options,
    extra: { ...extra, max: 1 },
  });
  await runtime.initialize();
  installRlsConnectionScope(runtime);
  await new RlsConnectionScopeService(runtime).onModuleInit();
  return {
    admin,
    runtime,
    schema,
    table: (name) => `"${schema}"."${name}"`,
    close: async () => {
      if (runtime.isInitialized) await runtime.destroy();
      if (admin.isInitialized) {
        await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
        await admin.query(`DROP ROLE IF EXISTS "${role}"`);
        await admin.destroy();
      }
    },
  };
}
