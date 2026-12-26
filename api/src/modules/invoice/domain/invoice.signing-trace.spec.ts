import { Invoice } from './invoice';
import { InvoiceMapper } from '../infra/invoice.mapper';

const tenantId = '11111111-1111-4111-8111-111111111111';
const certificateId = '22222222-2222-4222-8222-222222222222';

function create(requestedBy?: {
  type: 'user' | 'api_key' | 'system';
  id: string | null;
}) {
  return Invoice.create(
    {
      companyId: 'company-1',
      customer: null,
      service: {
        description: 'Serviço',
        code: '010101',
        municipalityCode: '3550308',
      },
      amount: 100,
      competenceDate: new Date('2026-11-01'),
      requestedBy,
    },
    tenantId,
  );
}

describe('Invoice signing trace', () => {
  it('records the signing certificate once: the same id is not a change', () => {
    const invoice = create();
    expect(invoice.recordSigningCertificate(certificateId)).toBe(true);
    expect(invoice.recordSigningCertificate(certificateId)).toBe(false);
    expect(
      invoice.recordSigningCertificate('33333333-3333-4333-8333-333333333333'),
    ).toBe(true);
  });

  it('records the cancellation certificate separately', () => {
    const invoice = create();
    expect(invoice.recordCancellationCertificate(certificateId)).toBe(true);
    expect(invoice.toSnapshot().signingCertificateId).toBeNull();
  });

  it('shows only the kind and a label of who authorized, never the raw id', () => {
    const invoice = create({ type: 'api_key', id: 'key-secret-id' });
    invoice.recordSigningCertificate(certificateId);
    const json = invoice.toJSON();
    expect(json.authorizedBy).toEqual({
      type: 'api_key',
      label: 'Chave de API',
    });
    expect(json.certificate).toEqual({ id: certificateId });
    expect(JSON.stringify(json)).not.toContain('key-secret-id');
    expect(json).not.toHaveProperty('requestedBy');
    expect(json).not.toHaveProperty('cancellationCertificateId');
  });

  it('an old invoice has no certificate and no authorizer', () => {
    const json = create().toJSON();
    expect(json.certificate).toBeNull();
    expect(json.authorizedBy).toBeNull();
  });

  it('the mapper keeps who asked and never writes the certificate ids', () => {
    const mapper = new InvoiceMapper();
    const invoice = create({ type: 'user', id: 'user-1' });
    invoice.recordSigningCertificate(certificateId);
    const orm = mapper.toPersistence(invoice);
    expect(orm.requestedByType).toBe('user');
    expect(orm.requestedById).toBe('user-1');
    expect(orm.signingCertificateId).toBeUndefined();
    orm.signingCertificateId = certificateId;
    expect(mapper.toDomain(orm).toSnapshot()).toMatchObject({
      signingCertificateId: certificateId,
      requestedBy: { type: 'user', id: 'user-1' },
    });
  });
});
