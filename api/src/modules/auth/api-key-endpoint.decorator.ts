import { applyDecorators, SetMetadata } from '@nestjs/common';
import { ApiExtension } from '@nestjs/swagger';

/** Marks an operation as part of Corvo's public API-key integration surface. */
export const API_KEY_ENDPOINT = 'apiKeyEndpoint';
/** Extension the public OpenAPI document uses to keep only the public operations. */
export const PUBLIC_OPERATION_EXTENSION = 'x-corvo-public';
/** Extension of the few public operations that need no API key (liveness). */
export const NO_AUTH_OPERATION_EXTENSION = 'x-corvo-no-auth';

export function ApiKeyEndpoint() {
  return applyDecorators(
    SetMetadata(API_KEY_ENDPOINT, true),
    ApiExtension(PUBLIC_OPERATION_EXTENSION, true),
  );
}

/** Publishes an operation that needs no API key (it must also be a `@PublicRoute()`). */
export function PublicApiEndpoint() {
  return applyDecorators(
    ApiExtension(PUBLIC_OPERATION_EXTENSION, true),
    ApiExtension(NO_AUTH_OPERATION_EXTENSION, true),
  );
}

/**
 * A route about the workspaces that use the key's plan: only a `full_access` key, and never with
 * the `Corvo-Workspace` header (the workspace is in the path).
 */
export const API_KEY_WORKSPACE_ROUTE = 'apiKeyWorkspaceRoute';
export const ApiKeyWorkspaceRoute = () =>
  applyDecorators(
    ApiKeyEndpoint(),
    SetMetadata(API_KEY_WORKSPACE_ROUTE, true),
  );

/** Header of an API-key request naming the workspace it is about. */
export const WORKSPACE_HEADER = 'Corvo-Workspace';
