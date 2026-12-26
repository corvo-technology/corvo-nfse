import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { IbptRates } from '../../domain/fiscal/ibpt.port';

const IBPT_API_URL = 'https://apidoni.ibpt.org.br/api/v1/produtos';
const TIMEOUT_MS = 3000;
/** The invalid-token error repeats on every note; say it once in a while, not every time. */
const AUTH_LOG_EVERY_MS = 10 * 60_000;

export interface IbptApiRate {
  rates: IbptRates;
  /** `Versao` of the IBPT table. */
  version: string;
  /** `YYYY-MM-DD`. */
  validFrom: string;
  validTo: string;
  key: string | null;
  source: string | null;
}

export type IbptApiResult =
  | { status: 'found'; rate: IbptApiRate }
  /** The API does not know the NCM (404 or an empty answer). */
  | { status: 'not_found' }
  /** Timeout, network, 403 or any other failure: nothing can be said about the NCM. */
  | { status: 'error' };

/** `dd/MM/yyyy` to `YYYY-MM-DD`, or null when it is not a date. */
const isoDate = (value: unknown): string | null => {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(
    typeof value === 'string' ? value : '',
  );
  return match ? `${match[3]}-${match[2]}-${match[1]}` : null;
};

const percent = (value: unknown): string | null => {
  const n = typeof value === 'number' ? value : Number.NaN;
  return Number.isFinite(n) && n >= 0 ? n.toFixed(2) : null;
};

/**
 * Client of the official IBPT API (one NCM per request). The token travels in the query string, so it
 * is never logged, never put in an error and never returned: what is written about a failure is the
 * status code or the error name.
 */
@Injectable()
export class IbptApiClient {
  private readonly logger = new Logger(IbptApiClient.name);
  private lastAuthLog = 0;

  constructor(private readonly config: ConfigService) {}

  /** True when both `IBPT_API_TOKEN` and `IBPT_CNPJ` are set. */
  get enabled(): boolean {
    return this.credentials() !== null;
  }

  async fetch(uf: string, ncm: string): Promise<IbptApiResult> {
    const credentials = this.credentials();
    if (!credentials) return { status: 'error' };
    if (!/^\d{8}$/.test(ncm) || !/^[A-Z]{2}$/.test(uf))
      return { status: 'not_found' };
    const url = new URL(IBPT_API_URL);
    url.search = new URLSearchParams({
      token: credentials.token,
      cnpj: credentials.cnpj,
      codigo: ncm,
      uf,
      ex: '0',
      descricao: 'Produto',
      unidadeMedida: 'UN',
      valor: '1',
      gtin: 'SEM GTIN',
    }).toString();

    let response: Response;
    try {
      response = await fetch(url, {
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { accept: 'application/json' },
      });
    } catch (error) {
      const name = error instanceof Error ? error.name : 'Error';
      this.logger.warn(
        `IBPT API request failed (${name}) for NCM ${ncm}/${uf}`,
      );
      return { status: 'error' };
    }
    if (response.status === 404) return { status: 'not_found' };
    if (response.status === 401 || response.status === 403) {
      const now = Date.now();
      if (now - this.lastAuthLog > AUTH_LOG_EVERY_MS) {
        this.lastAuthLog = now;
        this.logger.error(
          `IBPT API refused the credentials (HTTP ${response.status}): check IBPT_API_TOKEN and IBPT_CNPJ`,
        );
      }
      return { status: 'error' };
    }
    if (!response.ok) {
      this.logger.warn(`IBPT API answered HTTP ${response.status}`);
      return { status: 'error' };
    }
    let body: Record<string, unknown> | null;
    try {
      body = (await response.json()) as Record<string, unknown> | null;
    } catch {
      this.logger.warn('IBPT API answered a body that is not JSON');
      return { status: 'error' };
    }
    if (!body || typeof body !== 'object' || !body.Codigo)
      return { status: 'not_found' };
    const nationalFederal = percent(body.Nacional);
    const importedFederal = percent(body.Importado);
    const state = percent(body.Estadual);
    const municipal = percent(body.Municipal);
    const validFrom = isoDate(body.VigenciaInicio);
    const validTo = isoDate(body.VigenciaFim);
    if (
      nationalFederal === null ||
      importedFederal === null ||
      state === null ||
      municipal === null ||
      !validFrom ||
      !validTo ||
      typeof body.Versao !== 'string'
    ) {
      this.logger.warn(`IBPT API answer for NCM ${ncm}/${uf} is incomplete`);
      return { status: 'error' };
    }
    return {
      status: 'found',
      rate: {
        rates: { nationalFederal, importedFederal, state, municipal },
        version: body.Versao,
        validFrom,
        validTo,
        key: typeof body.Chave === 'string' ? body.Chave : null,
        source: typeof body.Fonte === 'string' ? body.Fonte : null,
      },
    };
  }

  private credentials(): { token: string; cnpj: string } | null {
    const token = this.config.get<string>('IBPT_API_TOKEN');
    const cnpj = this.config.get<string>('IBPT_CNPJ')?.replace(/\D/g, '');
    return token && cnpj?.length === 14 ? { token, cnpj } : null;
  }
}
