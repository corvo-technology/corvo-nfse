import { setupOpenApi } from '@/infra/openapi/setup';
import { randomUUID } from 'node:crypto';
import { raw, type Request, type Response, type NextFunction } from 'express';
import {
  HttpException,
  type INestApplication,
  type Type,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Logger } from 'nestjs-pino';
import helmet from 'helmet';
import type { CorsOptions } from '@nestjs/common/interfaces/external/cors-options.interface';
import { createConcurrencyLimit } from '@/shared/http/concurrency-limit.middleware';
import { createValidationPipe } from '@/shared/http/validation-pipe';
import type { AppConfig } from '@/infra/config/configuration';

export function resolveCorsOptions(appConfig: AppConfig): CorsOptions {
  return {
    origin: appConfig.corsOrigins,
    credentials: true,
    exposedHeaders: [
      'X-Request-Id',
      'X-RateLimit-Limit',
      'X-RateLimit-Remaining',
      'X-RateLimit-Reset',
      'Retry-After',
    ],
  };
}

/**
 * Paths served at the domain root, outside the versioned API prefix.
 * MCP clients discover the server via `/.well-known/mcp.json`, which must
 * not be namespaced under `/v1`.
 */
export const GLOBAL_PREFIX_EXCLUDES = [
  '/.well-known/mcp.json',
  '/.well-known/oauth-protected-resource',
  '/.well-known/oauth-protected-resource/v1/mcp',
  '/.well-known/oauth-protected-resource/mcp',
  '/.well-known/oauth-authorization-server',
  // Discovery of the administrative MCP (path-suffixed, RFC 8414 and 9728).
  '/.well-known/oauth-protected-resource/v1/platform-mcp',
  '/.well-known/oauth-authorization-server/v1/platform-mcp',
  // The download links of the invoice e-mails: the page and the two files.
  '/d/:token',
  '/d/:token/pdf',
  '/d/:token/xml',
];

export function configureHttpGlobalPrefix(
  app: INestApplication,
  apiPrefix: string,
): void {
  app.setGlobalPrefix(apiPrefix, { exclude: GLOBAL_PREFIX_EXCLUDES });
  // The MCP server is also served without the version prefix (`/mcp`), the
  // canonical address given to agents; `/v1/mcp` keeps working.
  app.use((req: { url: string }, _res: unknown, next: () => void) => {
    if (
      req.url === '/mcp' ||
      req.url.startsWith('/mcp/') ||
      req.url.startsWith('/mcp?')
    )
      req.url = `/${apiPrefix}${req.url}`;
    next();
  });
}

export async function createHttpApp(rootModule: Type<unknown>) {
  const app = await NestFactory.create<NestExpressApplication>(rootModule, {
    rawBody: true,
    bodyParser: false,
  });
  const configService = app.get(ConfigService);
  const appConfig = configService.getOrThrow<AppConfig>('app');

  app.useLogger(app.get(Logger));
  app.enableCors(resolveCorsOptions(appConfig));
  app.use(
    createConcurrencyLimit(
      configService.get<number>('MAX_CONCURRENT_REQUESTS') ?? 200,
    ),
  );
  configureHttpTransport(app);
  app.enableShutdownHooks();
  configureHttpGlobalPrefix(app, appConfig.apiPrefix);
  app.useGlobalPipes(createValidationPipe());
  setupOpenApi(app, configService);

  return app;
}

/**
 * Platform webhooks reach the connector as raw bytes: whatever the content
 * type, an unparseable body must not be turned into a 400 before the connector
 * can authenticate it (signatures are over the exact bytes).
 */
export function inboundRawBody() {
  const parse = raw({ type: () => true, limit: 256 * 1024 });
  return (req: Request, res: Response, next: NextFunction) =>
    /\/integrations\/inbound\//.test(req.path) ? parse(req, res, next) : next();
}

/**
 * Proxies (Cloudflare, tunnels) re-encode a zero-length POST as
 * `transfer-encoding: chunked` with no content-type. The CSRF guard must judge
 * the real bytes, not the framing: this probes the stream and flags
 * `req.emptyBody` when a mutation without content-type carries 0 bytes.
 */
export function emptyBodyProbe() {
  return (
    req: Request & { emptyBody?: boolean },
    _res: Response,
    next: NextFunction,
  ) => {
    const method = req.method.toUpperCase();
    if (
      ['GET', 'HEAD', 'OPTIONS'].includes(method) ||
      req.headers['content-type'] ||
      !req.headers['transfer-encoding'] ||
      /\/integrations\/inbound\//.test(req.path)
    )
      return next();
    let done = false;
    const finish = (empty: boolean) => {
      if (done) return;
      done = true;
      req.removeListener('data', onData);
      req.emptyBody = empty;
      if (!empty) req.pause();
      next();
    };
    const onData = (chunk: Buffer) => {
      if (chunk.length > 0) finish(false);
    };
    req.on('data', onData);
    req.once('end', () => finish(true));
    req.once('error', () => finish(false));
  };
}

export function configureHttpTransport(app: NestExpressApplication): void {
  app.disable('x-powered-by');
  app.use(helmet());
  app.use(
    (req: Request & { id?: string }, res: Response, next: NextFunction) => {
      req.id = randomUUID();
      res.setHeader('X-Request-Id', req.id);
      next();
    },
  );
  app.use(emptyBodyProbe());
  app.use(inboundRawBody());
  app.useBodyParser('json', { limit: '1mb' });
  app.useBodyParser('urlencoded', {
    limit: '100kb',
    extended: true,
  });
  app.use(
    (error: unknown, _req: Request, _res: Response, next: NextFunction) => {
      const failure = error as { type?: string; status?: number };
      if (failure?.type === 'entity.parse.failed')
        return next(
          new HttpException(
            { code: 'ERROR_INVALID_JSON', message: 'Invalid JSON body' },
            400,
          ),
        );
      if (failure?.type === 'entity.too.large')
        return next(
          new HttpException(
            {
              code: 'ERROR_PAYLOAD_TOO_LARGE',
              message: 'Request payload too large',
            },
            413,
          ),
        );
      if (
        failure?.type === 'encoding.unsupported' ||
        failure?.type === 'charset.unsupported'
      )
        return next(
          new HttpException(
            {
              code: 'ERROR_UNSUPPORTED_MEDIA_TYPE',
              message: 'Unsupported content encoding',
            },
            415,
          ),
        );
      next(error);
    },
  );
}
