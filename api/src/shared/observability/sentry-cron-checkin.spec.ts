import * as Sentry from '@sentry/nestjs';
import { withCronCheckIn } from './sentry-cron-checkin';

jest.mock('@sentry/nestjs', () => ({
  getClient: jest.fn(),
  withMonitor: jest.fn((_slug: string, cb: () => unknown) => cb()),
}));

const getClient = Sentry.getClient as jest.Mock;
const withMonitor = Sentry.withMonitor as jest.Mock;

describe('withCronCheckIn', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    getClient.mockReturnValue({});
  });

  it('sem slug: roda o job e não chama o Sentry', async () => {
    const job = jest.fn().mockResolvedValue('ok');
    await expect(withCronCheckIn(undefined, job)).resolves.toBe('ok');
    await expect(withCronCheckIn('', job)).resolves.toBe('ok');
    expect(job).toHaveBeenCalledTimes(2);
    expect(withMonitor).not.toHaveBeenCalled();
  });

  it('sem Sentry inicializado: roda o job e não chama withMonitor', async () => {
    getClient.mockReturnValue(undefined);
    const job = jest.fn().mockResolvedValue('ok');
    await expect(withCronCheckIn('corvo-billing-hourly', job)).resolves.toBe(
      'ok',
    );
    expect(withMonitor).not.toHaveBeenCalled();
  });

  it('com slug: faz check-in com o slug e o schedule horário em UTC', async () => {
    const job = jest.fn().mockResolvedValue('ok');
    await withCronCheckIn('corvo-billing-hourly', job);
    expect(withMonitor).toHaveBeenCalledWith('corvo-billing-hourly', job, {
      schedule: { type: 'crontab', value: '0 * * * *' },
      checkinMargin: 10,
      maxRuntime: 30,
      timezone: 'UTC',
    });
  });

  it('erro no job: propaga (o withMonitor do SDK registra o check-in de erro)', async () => {
    const boom = new Error('boom');
    withMonitor.mockImplementationOnce(async (_s: string, cb: () => unknown) =>
      cb(),
    );
    await expect(
      withCronCheckIn('corvo-billing-hourly', () => Promise.reject(boom)),
    ).rejects.toBe(boom);
  });
});
