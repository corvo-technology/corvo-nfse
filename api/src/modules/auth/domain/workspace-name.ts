export const WORKSPACE_NAME_MIN = 2;
export const WORKSPACE_NAME_MAX = 60;

/** No control characters, nor the bidi overrides that reorder the text around a name. */
export const WORKSPACE_NAME_PATTERN =
  /^[^\p{Cc}\u2028\u2029\u202a-\u202e\u2066-\u2069]*$/u;

/** What a workspace nobody named is called in e-mails and over MCP (the panel has its own translations). */
export const DEFAULT_WORKSPACE_NAME = 'Meu workspace';
