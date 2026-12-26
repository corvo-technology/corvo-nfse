import { HttpException } from '@nestjs/common';
import { McpToolError } from './tool-error';

/** What the agent can do about each office-mode refusal. Fixed texts: nothing here comes from user data. */
const HINTS: Record<string, string> = {
  PROXY_MODE_UNAVAILABLE:
    'O recurso ainda não foi liberado nesta instalação: quem opera a Corvo precisa ligar a trava NFSE_PROXY_MODE_ENABLED. Não há o que fazer pelo MCP; explique isso à pessoa.',
  PROXY_MODE_DISABLED:
    'Para usar certificado de procurador, ligue o modo escritório com workspace_settings_update (proxy_mode: true), mostrando a prévia à pessoa antes do confirm.',
  PROXY_MODE_IN_USE:
    'Desvincule as empresas do certificado do escritório (company_update com certificate_id: null) antes de desligar o modo.',
  CERTIFICATE_IN_USE:
    'Troque o certificado (certificate_replace) ou desvincule as empresas antes de remover.',
  CERTIFICATE_NOT_IN_TENANT:
    'Confira o id com certificate_list: o certificado precisa ser deste workspace e ambiente.',
  CERTIFICATE_DETACH_NOT_ALLOWED:
    'certificate_id: null só desvincula a empresa de um certificado do escritório.',
  PROXY_CERTIFICATE_NOT_ALLOWED:
    'Esta operação precisa do certificado próprio da empresa (certificate_upload com tax_id).',
};

/**
 * Turns a refusal of the office mode into a message with its code and what to do next, so the
 * agent can act on it. Any other error goes on untouched (and a server error stays generic).
 */
export function explainProxyError(error: unknown): Error {
  if (!(error instanceof HttpException)) {
    return error instanceof Error ? error : new Error('Tool execution failed');
  }
  const body = error.getResponse();
  const code =
    typeof body === 'object' && body !== null && 'code' in body
      ? String(body.code)
      : null;
  // A 500 stays as it is: it is unexpected, and the server reports it.
  if (error.getStatus() === 500) return error;
  if (error.getStatus() >= 500 || code === null) {
    return error.getStatus() >= 500
      ? new McpToolError('Não foi possível concluir. Tente de novo.')
      : error;
  }
  const message = error.message;
  const hint = HINTS[code];
  return new McpToolError(`${code}: ${message}${hint ? ` ${hint}` : ''}`, {
    cause: error,
  });
}
