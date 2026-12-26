/**
 * The administrative MCP server of the platform owner (`/v1/platform-mcp`). It is a
 * separate OAuth authorization server from the customers' MCP: its own audience,
 * client ids, scopes, tables and lifetimes.
 */
export const PLATFORM_MCP_TOKEN_AUDIENCE = 'corvo-platform-mcp';
/** Must never match the customers' `MCP_CLIENT_ID_PATTERN` (`corvo-mcp...`). */
export const PLATFORM_MCP_CLIENT_PREFIX = 'corvo-platform-mcp-';
export const PLATFORM_MCP_CLIENT_ID_PATTERN =
  /^corvo-platform-mcp-[A-Za-z0-9_-]{8,40}$/;

export const PLATFORM_SCOPE_READ = 'platform:read';
export const PLATFORM_SCOPE_ROADMAP = 'platform:roadmap';
/** `platform:read` is always granted; the others start unticked on the consent screen. */
export const PLATFORM_MCP_SCOPES = [
  PLATFORM_SCOPE_READ,
  PLATFORM_SCOPE_ROADMAP,
] as const;
export type PlatformMcpScope = (typeof PLATFORM_MCP_SCOPES)[number];

export const ACCESS_TOKEN_TTL_SECONDS = 10 * 60;
/** Counted from the consent; refreshing never pushes it forward. */
export const CONNECTION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const AUTHORIZATION_CODE_TTL_MS = 5 * 60 * 1000;
export const CONFIRMATION_TTL_SECONDS = 5 * 60;
/** JSON-RPC messages per connection per minute. */
export const RATE_LIMIT_PER_MINUTE = 30;
export const MAX_BATCH = 5;

/** Keeps the known scopes; `platform:read` is always in. */
export function parsePlatformScopes(
  scope: string | undefined,
): PlatformMcpScope[] {
  const asked = new Set((scope ?? '').split(/\s+/));
  return PLATFORM_MCP_SCOPES.filter(
    (name) => name === PLATFORM_SCOPE_READ || asked.has(name),
  );
}
