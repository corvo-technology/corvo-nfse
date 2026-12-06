import { CompanyCertificateReader } from './company-certificate-reader';

describe('CompanyCertificateReader', () => {
  const future = new Date(Date.now() + 86_400_000);
  const past = new Date(Date.now() - 86_400_000);

  it('asks for every company in one query, not one per company', async () => {
    const certRepo = {
      findActivePointedByCompanyIds: jest.fn().mockResolvedValue([
        { companyId: 'a', certificate: { validUntil: future } },
        { companyId: 'b', certificate: { validUntil: past } },
      ]),
    };
    const reader = new CompanyCertificateReader(certRepo as never);

    const result = await reader.activeCertificateCounts(
      ['a', 'b', 'c'],
      'live',
      'tenant-1',
    );

    expect(certRepo.findActivePointedByCompanyIds).toHaveBeenCalledTimes(1);
    expect(certRepo.findActivePointedByCompanyIds).toHaveBeenCalledWith(
      ['a', 'b', 'c'],
      'tenant-1',
      'live',
    );
    // a points to a valid certificate; b to an expired one; c to none.
    expect(Object.fromEntries(result)).toEqual({ a: true, b: false, c: false });
  });

  it('a company whose only certificates are in the history (pointer cleared) has none', async () => {
    const certRepo = {
      findActivePointedByCompanyIds: jest.fn().mockResolvedValue([]),
    };
    const reader = new CompanyCertificateReader(certRepo as never);
    await expect(
      reader.hasActiveCertificate('a', 'live', 'tenant-1'),
    ).resolves.toBe(false);
  });

  it('hasActiveCertificate is true for a valid certificate the company points to', async () => {
    const certRepo = {
      findActivePointedByCompanyIds: jest
        .fn()
        .mockResolvedValue([
          { companyId: 'a', certificate: { validUntil: future } },
        ]),
    };
    const reader = new CompanyCertificateReader(certRepo as never);
    await expect(
      reader.hasActiveCertificate('a', 'live', 'tenant-1'),
    ).resolves.toBe(true);
  });

  it('summarizes the certificate of each company: source and holder name, never the tax id', async () => {
    const certRepo = {
      findActivePointedByCompanyIds: jest.fn().mockResolvedValue([
        {
          companyId: 'a',
          certificate: {
            id: 'c1',
            purpose: 'proxy',
            holder: { name: 'Joao Silva', taxId: '12345678909', kind: 'cpf' },
            subject: 'CN=JOAO SILVA:12345678909',
            validUntil: future,
          },
        },
        {
          companyId: 'b',
          certificate: {
            id: 'c2',
            purpose: 'company',
            holder: { name: 'Empresa Ltda', taxId: null, kind: 'unknown' },
            validUntil: future,
          },
        },
        {
          companyId: 'd',
          certificate: {
            id: 'c3',
            purpose: 'company',
            holder: { name: 'x' },
            validUntil: past,
          },
        },
      ]),
    };
    const reader = new CompanyCertificateReader(certRepo as never);
    const result = await reader.activeCertificateSummaries(
      ['a', 'b', 'c', 'd'],
      'live',
      'tenant-1',
    );
    expect(certRepo.findActivePointedByCompanyIds).toHaveBeenCalledTimes(1);
    expect(result.get('a')).toEqual({
      id: 'c1',
      source: 'proxy',
      holderName: 'Joao Silva',
      validUntil: future,
    });
    expect(result.get('b')?.source).toBe('own');
    expect(result.has('c')).toBe(false);
    expect(result.has('d')).toBe(false);
    expect(JSON.stringify([...result])).not.toContain('12345678909');
  });
});
