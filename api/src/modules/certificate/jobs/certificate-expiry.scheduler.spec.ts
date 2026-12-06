import { CertificateExpiryScheduler } from './certificate-expiry.scheduler';

describe('CertificateExpiryScheduler', () => {
  let certRepo: {
    expireAndListAffected: jest.Mock;
    findExpiringSoon: jest.Mock;
  };
  let eventBus: { publishBestEffort: jest.Mock };
  let companyRepo: { batchRecomputeStatus: jest.Mock };
  let scheduler: CertificateExpiryScheduler;

  beforeEach(() => {
    certRepo = {
      expireAndListAffected: jest.fn().mockResolvedValue([]),
      findExpiringSoon: jest.fn().mockResolvedValue([]),
    };
    eventBus = { publishBestEffort: jest.fn() };
    companyRepo = {
      batchRecomputeStatus: jest.fn().mockResolvedValue(undefined),
    };
    scheduler = new CertificateExpiryScheduler(
      {
        visit: async (_kind: string, work: (id: string) => Promise<void>) =>
          work('tenant-1'),
      } as never,
      certRepo as any,
      companyRepo as any,
      eventBus as never,
    );
  });

  const group = (
    certificateId: string,
    names: string[],
    validUntil: Date,
    purpose: 'company' | 'proxy' = 'proxy',
  ) => ({
    certificateId,
    purpose,
    holderName: 'Escritorio Exemplo',
    validUntil,
    companies: names.map((name, i) => ({ id: `${certificateId}-${i}`, name })),
    allCompanyIds: names.map((_, i) => `${certificateId}-${i}`),
  });

  const notices = () =>
    (
      eventBus.publishBestEffort.mock.calls as unknown as Array<
        [
          {
            notice: {
              certificateId: string;
              stage: number;
              companies: Array<{ name: string }>;
            };
          },
        ]
      >
    ).map(([event]) => event.notice);

  it('marks expired certificates and recomputes every affected company in batch', async () => {
    certRepo.expireAndListAffected.mockResolvedValue([
      group('k1', ['A', 'B'], new Date()),
      group('k2', ['C'], new Date(), 'company'),
    ]);

    await scheduler.handleExpiry();

    expect(certRepo.expireAndListAffected).toHaveBeenCalledTimes(1);
    expect(companyRepo.batchRecomputeStatus).toHaveBeenCalledWith(
      ['k1-0', 'k1-1', 'k2-0'],
      'tenant-1',
    );
  });

  it('does not call batchRecomputeStatus when no certificates expired', async () => {
    await scheduler.handleExpiry();

    expect(certRepo.expireAndListAffected).toHaveBeenCalledTimes(1);
    expect(companyRepo.batchRecomputeStatus).not.toHaveBeenCalled();
  });

  it('warns once per certificate, 30 days ahead and 7 days ahead once it is closer', async () => {
    const day = 86_400_000;
    const fifty = Array.from({ length: 50 }, (_, i) => `Empresa ${i}`);
    certRepo.findExpiringSoon.mockResolvedValue([
      group('far', fifty, new Date(Date.now() + 20 * day)),
      group('near', ['Perto'], new Date(Date.now() + 3 * day), 'company'),
    ]);

    await scheduler.handleExpiry();

    expect(notices()).toHaveLength(2);
    expect(notices()[0]).toMatchObject({
      certificateId: 'far',
      stage: 30,
      purpose: 'proxy',
    });
    expect(notices()[0].companies).toHaveLength(50);
    expect(notices()[1]).toMatchObject({ certificateId: 'near', stage: 7 });
  });

  it('announces an expired certificate once, with the live companies that use it', async () => {
    certRepo.expireAndListAffected.mockResolvedValue([
      group('k1', ['A', 'B', 'C'], new Date()),
    ]);

    await scheduler.handleExpiry();

    expect(notices()).toHaveLength(1);
    expect(notices()[0]).toMatchObject({ certificateId: 'k1', stage: 0 });
    expect(notices()[0].companies.map((c) => c.name)).toEqual(['A', 'B', 'C']);
  });

  it('does not announce an expired certificate used only by test companies, but still recomputes them', async () => {
    certRepo.expireAndListAffected.mockResolvedValue([
      { ...group('k1', [], new Date()), allCompanyIds: ['t1'] },
    ]);

    await scheduler.handleExpiry();

    expect(eventBus.publishBestEffort).not.toHaveBeenCalled();
    expect(companyRepo.batchRecomputeStatus).toHaveBeenCalledWith(
      ['t1'],
      'tenant-1',
    );
  });
});
