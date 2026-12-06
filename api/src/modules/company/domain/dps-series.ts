import { UnprocessableEntityException } from '@nestjs/common';

/** The series is not a number from 1 to 99999 (up to 4 digits, or 5 digits starting at 0-8). */
export class DpsSeriesInvalidError extends UnprocessableEntityException {
  constructor() {
    super({
      code: 'DPS_SERIES_INVALID',
      message:
        'A série da DPS deve ser um número de 1 a 99999, sem letras (até 4 dígitos, ou 5 dígitos começando de 0 a 8).',
    });
  }
}

/** The company already reserved a DPS number, so its series can no longer change. */
export class DpsSeriesLockedError extends UnprocessableEntityException {
  constructor() {
    super({
      code: 'DPS_SERIES_LOCKED',
      message:
        'A série da DPS só pode mudar antes da primeira nota da empresa neste ambiente.',
    });
  }
}

const SERIES = /^([0-9]{1,4}|[0-8][0-9]{4})$/;

/** Validates a DPS series and drops leading zeros ("007" becomes "7"). Throws DpsSeriesInvalidError. */
export function parseDpsSeries(raw: unknown): string {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!SERIES.test(text)) throw new DpsSeriesInvalidError();
  const value = Number(text);
  if (value < 1) throw new DpsSeriesInvalidError();
  return String(value);
}
