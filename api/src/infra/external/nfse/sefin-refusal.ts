import { HttpStatusError, ReceitaRejectionError } from 'open-nfse';

/**
 * What a failed Sefin call says about authorization, in the shape `isProxyAuthorizationRefusal`
 * reads. `sefinResponse` is true only when the answer was a Sefin body that was read (a Receita
 * rejection or a JSON body with `erro`/`erros`): a WAF page, a gateway answer or a bare 401/403
 * never counts, so a transient block cannot read as "no procuração".
 */
export interface SefinRefusalFacts {
  httpStatus?: number;
  sefinResponse: boolean;
  errors: Array<{ codigo?: string; descricao?: string }>;
}

function errorsOf(body: unknown): SefinRefusalFacts['errors'] | null {
  if (!body || typeof body !== 'object') return null;
  const raw = body as { erro?: unknown; erros?: unknown; mensagens?: unknown };
  const list = [raw.erro, raw.erros, raw.mensagens].flatMap(
    (value): unknown[] =>
      Array.isArray(value) ? (value as unknown[]) : value ? [value] : [],
  );
  if (list.length === 0) return null;
  const items = list.flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const e = item as { codigo?: unknown; descricao?: unknown };
    return [
      {
        codigo: typeof e.codigo === 'string' ? e.codigo : undefined,
        descricao: typeof e.descricao === 'string' ? e.descricao : undefined,
      },
    ];
  });
  // Only items in the Sefin shape count: `{"erro":"Acesso negado"}` (a string) or `{"erros":[]}`
  // is what a WAF or gateway can answer in JSON, and it must not read as a Sefin verdict.
  const sefinShaped = items.filter(
    (e) => e.codigo !== undefined || e.descricao !== undefined,
  );
  return sefinShaped.length > 0 ? sefinShaped : null;
}

export function sefinRefusalFacts(error: unknown): SefinRefusalFacts {
  if (error instanceof ReceitaRejectionError)
    return {
      sefinResponse: true,
      errors: error.mensagens.map((m) => ({
        codigo: m.codigo,
        descricao: m.descricao,
      })),
    };
  if (error instanceof HttpStatusError) {
    let parsed: unknown;
    try {
      parsed = error.body ? JSON.parse(error.body) : undefined;
    } catch {
      parsed = undefined;
    }
    const errors = errorsOf(parsed);
    return {
      httpStatus: error.status,
      sefinResponse: errors !== null,
      errors: errors ?? [],
    };
  }
  return { sefinResponse: false, errors: [] };
}
