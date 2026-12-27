/** Imported before AppModule by the admin MCP e2e: the environment is read at load time. */
export const PLATFORM_ADMIN_TEST_EMAIL = 'dono.plataforma@example.com';

process.env.PLATFORM_MCP_ENABLED = 'true';
process.env.PLATFORM_ADMIN_EMAILS = PLATFORM_ADMIN_TEST_EMAIL;
