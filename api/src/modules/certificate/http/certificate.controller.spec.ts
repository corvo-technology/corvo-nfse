import type { RequestWithAuthContext } from '@/modules/auth/auth-context';
import type { CertificateService } from '../application/certificate.service';
import { CertificateController } from './certificate.controller';

const metadata = (purpose: 'company' | 'proxy') => ({
  id: 'cert-1',
  companyId: purpose === 'company' ? 'c1' : null,
  purpose,
  holder: { taxId: '12345678909', kind: 'cpf', name: 'Contador Exemplo' },
  serialNumber: '01',
  issuer: 'AC Exemplo',
  subject: 'CN=CONTADOR EXEMPLO:12345678909',
  fingerprint: 'ab',
  validFrom: new Date('2026-01-01'),
  validUntil: new Date('2027-01-01'),
  status: 'active',
  createdAt: new Date('2026-01-01'),
});

async function listWith(purpose: 'company' | 'proxy') {
  const service = {
    listPage: jest.fn().mockResolvedValue({
      map: (fn: (m: unknown) => unknown) => [metadata(purpose)].map(fn),
    }),
  };
  const controller = new CertificateController(
    service as unknown as CertificateService,
  );
  return (await controller.list(
    'c1',
    {
      authContext: { activeTenantId: 't1', executionEnvironment: 'live' },
    } as unknown as RequestWithAuthContext,
    {},
  )) as unknown as Array<Record<string, unknown>>;
}

describe('CertificateController public view', () => {
  it('shows only the holder name for an office certificate, never the tax id in the subject', async () => {
    const [view] = await listWith('proxy');
    expect(view.subject).toBe('Contador Exemplo');
    expect(JSON.stringify(view)).not.toContain('12345678909');
  });

  it('keeps the subject of the own certificate of the company', async () => {
    const [view] = await listWith('company');
    expect(view.subject).toBe('CN=CONTADOR EXEMPLO:12345678909');
  });
});
