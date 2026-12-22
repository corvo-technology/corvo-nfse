import 'reflect-metadata';
import type { AuthContext } from '@/modules/auth/auth-context';
import { createNfseIssueHandler } from './nfse-issue.tool';
import { createNfseRepeatHandler } from './nfse-repeat.tool';

const live = {
  tenantId: 'tenant-1',
  activeTenantId: 'tenant-1',
  executionEnvironment: 'live',
} as unknown as AuthContext;
const COMPANY = '11111111-1111-4111-8111-111111111111';
const SOURCE = '22222222-2222-4222-8222-222222222222';

const snapshot = {
  companyId: COMPANY,
  customerSnapshot: { name: 'Cliente Exemplo', taxId: '12345678909' },
  serviceSnapshot: {
    code: '010101',
    description: 'Consultoria',
    municipalityCode: '3550308',
  },
  amount: 150,
  competenceDate: new Date('2027-01-10T00:00:00Z'),
};
const invoice = {
  id: 'invoice-1',
  companyId: COMPANY,
  toSnapshot: () => snapshot,
};
const companies = {
  findById: jest.fn().mockResolvedValue({
    toSnapshot: () => ({
      id: COMPANY,
      legalName: 'Empresa Teste LTDA',
      taxId: '11222333000181',
    }),
  }),
};
const expected = {
  company: { legal_name: 'Empresa Teste LTDA', tax_id: '11222333000181' },
  customer: { name: 'Cliente Exemplo', tax_id: '12345678909' },
  amount: 150,
  service: { code: '010101', description: 'Consultoria' },
  competence_date: '2027-01-10',
};

describe('live emission previews', () => {
  const emitter = {
    emit: jest.fn(),
    preview: jest
      .fn()
      .mockResolvedValue({ kind: 'invoice', invoice, replay: false }),
  };
  beforeEach(() => emitter.emit.mockClear());

  it('nfse_issue describes the note and issues nothing', async () => {
    const out = await createNfseIssueHandler(emitter, companies)(
      { company_id: COMPANY, amount: 150 },
      live,
    );

    expect(out).toMatchObject({ status: 'preview', preview: expected });
    expect(emitter.emit).not.toHaveBeenCalled();
  });

  it('nfse_repeat describes the copy and issues nothing', async () => {
    const source = { id: SOURCE, toSnapshot: () => snapshot };
    const out = await createNfseRepeatHandler(
      emitter,
      {
        findByIdAndTenantId: jest.fn().mockResolvedValue(source),
        findByAccessKeyAndTenantId: jest.fn(),
      },
      companies,
    )({ invoice_id: SOURCE }, live);

    expect(out).toMatchObject({
      status: 'preview',
      preview: { ...expected, copied_from_invoice_id: SOURCE },
    });
    expect(emitter.emit).not.toHaveBeenCalled();
  });
});
