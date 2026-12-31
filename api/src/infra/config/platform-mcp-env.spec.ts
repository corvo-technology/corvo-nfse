import { parseEnvConfig } from './env.schema';

describe('PLATFORM_MCP_ENABLED', () => {
  const base = { NODE_ENV: 'test' };

  it('vem desligada', () => {
    expect(parseEnvConfig(base).PLATFORM_MCP_ENABLED).toBe(false);
  });

  it('aceita true e recusa outro texto', () => {
    expect(
      parseEnvConfig({ ...base, PLATFORM_MCP_ENABLED: 'true' })
        .PLATFORM_MCP_ENABLED,
    ).toBe(true);
    expect(() =>
      parseEnvConfig({ ...base, PLATFORM_MCP_ENABLED: 'talvez' }),
    ).toThrow();
  });
});
