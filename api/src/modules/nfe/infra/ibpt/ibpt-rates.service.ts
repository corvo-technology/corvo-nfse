import { Injectable, Logger } from '@nestjs/common';
import {
  IIbptTable,
  type IbptLookupResult,
} from '../../domain/fiscal/ibpt.port';
import {
  IbptApiClient,
  type IbptApiRate,
  type IbptApiResult,
} from './ibpt-api.client';
import { IbptRateCache } from './ibpt-rate-cache';
import { IbptTable } from './ibpt-table';

type Found = Extract<IbptLookupResult, { status: 'found' }>;

/**
 * A failed, empty or already-expired answer is not asked again for this long, so a bad NCM or a stale
 * IBPT table does not slow every note with a new API call (up to 3 s each).
 */
const NEGATIVE_TTL_MS = 10 * 60_000;

/** Today in Brasília, `YYYY-MM-DD`. */
export const saoPauloToday = (now: Date = new Date()): string =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);

const asFound = (rate: IbptApiRate): Found => ({
  status: 'found',
  rates: rate.rates,
  version: rate.version,
  validTo: rate.validTo,
});

/**
 * Where the approximate-tax rates come from, in this order: the local file table (when valid), the
 * Postgres cache (when valid), the IBPT API (then cached). Without `IBPT_API_TOKEN` + `IBPT_CNPJ` only
 * the local table answers, exactly as before. When nothing valid is found but an expired rate exists,
 * it is returned and the fiscal step warns `IBPT_TABLE_EXPIRED`.
 */
@Injectable()
export class IbptRatesService implements IIbptTable {
  private readonly logger = new Logger(IbptRatesService.name);
  private readonly inFlight = new Map<string, Promise<IbptApiResult>>();
  private readonly negative = new Map<
    string,
    { until: number; result: IbptApiResult }
  >();

  constructor(
    private readonly table: IbptTable,
    private readonly api: IbptApiClient,
    private readonly cache: IbptRateCache,
  ) {}

  async lookup(rawUf: string, ncm: string): Promise<IbptLookupResult> {
    const local = await this.table.lookup(rawUf, ncm);
    if (!this.api.enabled) return local;
    const uf = rawUf.toUpperCase();
    const today = saoPauloToday();
    if (local.status === 'found' && local.validTo >= today) return local;

    const cached = await this.cached(uf, ncm);
    if (cached && cached.validTo >= today) return asFound(cached);

    const fetched = await this.fetchAndStore(uf, ncm);
    if (fetched.status === 'found') return asFound(fetched.rate);

    // No valid rate: the freshest expired one, else what the local table said.
    const expired = [
      local.status === 'found' ? local : null,
      cached ? asFound(cached) : null,
    ]
      .filter((f): f is Found => f !== null)
      .sort((a, b) => b.validTo.localeCompare(a.validTo))[0];
    if (expired) return expired;
    if (fetched.status === 'not_found' && local.status === 'unavailable')
      return { status: 'ncm_not_found', version: 'IBPT-API' };
    return local;
  }

  /** Asks the API again for one NCM and stores the answer (the daily refresh; skips the negative memory). */
  refresh(uf: string, ncm: string): Promise<IbptApiResult> {
    return this.fetchAndStore(uf, ncm, true);
  }

  private async cached(uf: string, ncm: string): Promise<IbptApiRate | null> {
    try {
      return await this.cache.get(uf, ncm);
    } catch (error) {
      this.logger.error('IBPT cache could not be read', error);
      return null;
    }
  }

  private fetchAndStore(
    uf: string,
    ncm: string,
    force = false,
  ): Promise<IbptApiResult> {
    const key = `${uf}:${ncm}`;
    const blocked = this.negative.get(key);
    if (!force && blocked && blocked.until > Date.now())
      return Promise.resolve(blocked.result);
    let running = this.inFlight.get(key);
    if (!running) {
      running = this.doFetch(uf, ncm, key).finally(() =>
        this.inFlight.delete(key),
      );
      this.inFlight.set(key, running);
    }
    return running;
  }

  private async doFetch(
    uf: string,
    ncm: string,
    key: string,
  ): Promise<IbptApiResult> {
    const result = await this.api.fetch(uf, ncm);
    const now = Date.now();
    if (result.status !== 'found') {
      this.negative.set(key, { until: now + NEGATIVE_TTL_MS, result });
      return result;
    }
    // Expired but well-formed: still stored and returned as found, just not asked again for a while.
    if (result.rate.validTo < saoPauloToday(new Date(now)))
      this.negative.set(key, { until: now + NEGATIVE_TTL_MS, result });
    else this.negative.delete(key);
    try {
      await this.cache.upsert(uf, ncm, result.rate);
    } catch (error) {
      // The rate is good for this note even when it could not be stored.
      this.logger.error('IBPT cache could not be written', error);
    }
    return result;
  }
}
