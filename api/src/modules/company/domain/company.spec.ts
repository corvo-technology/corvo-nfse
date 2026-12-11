import { Company } from './company';
import { VALID_CNPJ } from '@/shared/fiscal/fixtures';

describe('Company', () => {
  describe('names without line breaks', () => {
    const base = {
      taxId: VALID_CNPJ,
      taxRegime: 'Simples Nacional' as const,
      municipalityCode: '3550308',
    };

    it('takes control characters out of legalName and tradeName on create', () => {
      const company = Company.create(
        {
          ...base,
          legalName: 'Acme\r\nBcc: x@y.com',
          tradeName: ' Loja\u0000\t do  Zé\n',
        },
        'tenant-123',
      );
      expect(company.legalName).toBe('Acme Bcc: x@y.com');
      expect(company.tradeName).toBe('Loja do Zé');
    });

    it('does the same on update', () => {
      const company = Company.create(
        { ...base, legalName: 'Acme' },
        'tenant-123',
      );
      company.update({ legalName: 'Nova\r\nLtda', tradeName: 'A\nB' });
      expect(company.legalName).toBe('Nova Ltda');
      expect(company.tradeName).toBe('A B');
    });
  });

  describe('create', () => {
    it('creates a company with valid input', () => {
      const input = {
        legalName: 'Acme Corporation',
        taxId: VALID_CNPJ,
        taxRegime: 'Simples Nacional' as const,
        municipalityCode: '3550308',
      };

      const company = Company.create(input, 'tenant-123');

      expect(company.legalName).toBe('Acme Corporation');
      expect(company.taxId).toBe(VALID_CNPJ);
      expect(company.status).toBe('pending_setup');
      expect(company.tenantId).toBe('tenant-123');
      expect(company.id).toBeDefined();
      expect(company.createdAt).toBeInstanceOf(Date);
    });

    it('sets status to pending_setup on creation', () => {
      const company = Company.create(
        {
          legalName: 'Test Company',
          taxId: VALID_CNPJ,
          taxRegime: 'Lucro Presumido',
          municipalityCode: '3550308',
        },
        'tenant-123',
      );

      expect(company.status).toBe('pending_setup');
      expect(company.isReady).toBe(false);
    });

    it('throws when legalName is empty', () => {
      expect(() =>
        Company.create(
          {
            legalName: '   ',
            taxId: VALID_CNPJ,
            taxRegime: 'MEI',
            municipalityCode: '3550308',
          },
          'tenant-123',
        ),
      ).toThrow('Company.legalName is required');
    });

    it('throws when taxId is empty', () => {
      expect(() =>
        Company.create(
          {
            legalName: 'Valid Name',
            taxId: '',
            taxRegime: 'MEI',
            municipalityCode: '3550308',
          },
          'tenant-123',
        ),
      ).toThrow('Company.taxId is required');
    });

    it('does not throw when taxRegime is missing (regime lives on the fiscal profile)', () => {
      const company = Company.create(
        {
          legalName: 'Valid Name',
          taxId: VALID_CNPJ,
          municipalityCode: '3550308',
        } as never,
        'tenant-123',
      );
      expect(company.legalName).toBe('Valid Name');
    });

    it('ignores regime input and keeps it off the aggregate snapshot', () => {
      const company = Company.create(
        {
          legalName: 'Valid Name',
          taxId: VALID_CNPJ,
          taxRegime: 'MEI',
          simpleNational: true,
          specialRegime: '3',
          municipalityCode: '3550308',
        },
        'tenant-123',
      );
      const snapshot = company.toSnapshot();
      expect(snapshot).not.toHaveProperty('taxRegime');
      expect(snapshot).not.toHaveProperty('simpleNational');
      expect(snapshot).not.toHaveProperty('specialRegime');
    });

    it('trims whitespace from legalName and taxId', () => {
      const company = Company.create(
        {
          legalName: '  Acme Corp  ',
          taxId: '  11.222.333/0001-81  ',
          taxRegime: 'MEI',
          municipalityCode: '3550308',
        },
        'tenant-123',
      );

      expect(company.legalName).toBe('Acme Corp');
      expect(company.taxId).toBe(VALID_CNPJ);
    });

    it('sets environment to sandbox by default', () => {
      const company = Company.create(
        {
          legalName: 'Test Company',
          taxId: VALID_CNPJ,
          taxRegime: 'MEI',
          municipalityCode: '3550308',
        },
        'tenant-123',
      );

      expect(company.environment).toBe('test');
    });

    it('allows production environment when specified', () => {
      const company = Company.create(
        {
          legalName: 'Test Company',
          taxId: VALID_CNPJ,
          taxRegime: 'MEI',
          municipalityCode: '3550308',
          environment: 'live',
        },
        'tenant-123',
      );

      expect(company.environment).toBe('live');
    });

    it('stores optional address fields', () => {
      const company = Company.create(
        {
          legalName: 'Test Company',
          taxId: VALID_CNPJ,
          taxRegime: 'MEI',
          municipalityCode: '3550308',
          address: {
            street: 'Main Street',
            number: '123',
            city: 'Sao Paulo',
            state: 'SP',
            zip: '01234567',
          },
        },
        'tenant-123',
      );

      expect(company.addressStreet).toBe('Main Street');
      expect(company.addressNumber).toBe('123');
      expect(company.addressCity).toBe('Sao Paulo');
      expect(company.addressState).toBe('SP');
      expect(company.addressZip).toBe('01234567');
    });
  });

  describe('markReady', () => {
    it('marks company as ready when status changes', () => {
      const company = Company.create(
        {
          legalName: 'Test Company',
          taxId: VALID_CNPJ,
          taxRegime: 'MEI',
          municipalityCode: '3550308',
          municipalReg: 'INSCRICAO123',
        },
        'tenant-123',
      );

      expect(company.isReady).toBe(false);
      company.markReady();
      expect(company.status).toBe('ready');
      expect(company.isReady).toBe(true);
    });

    it('can become ready without a municipal registration', () => {
      const company = Company.create(
        {
          legalName: 'Test Company',
          taxId: VALID_CNPJ,
          taxRegime: 'MEI',
          municipalityCode: '3550308',
          environment: 'live',
        },
        'tenant-123',
      );

      expect(() => company.markReady()).not.toThrow();
      expect(company.status).toBe('ready');
    });

    it('throws when trying to mark a blocked company as ready', () => {
      const company = Company.create(
        {
          legalName: 'Test Company',
          taxId: VALID_CNPJ,
          taxRegime: 'MEI',
          municipalityCode: '3550308',
        },
        'tenant-123',
      );

      company.markBlocked();
      expect(() => company.markReady()).toThrow(/blocked/);
    });

    it('increments updatedAt when marking ready', () => {
      const company = Company.create(
        {
          legalName: 'Test Company',
          taxId: VALID_CNPJ,
          taxRegime: 'MEI',
          municipalityCode: '3550308',
          municipalReg: 'INSCRICAO123',
        },
        'tenant-123',
      );
      const originalUpdatedAt = company.updatedAt;

      // Wait a tiny bit to ensure time difference
      company.markReady();

      expect(company.updatedAt.getTime()).toBeGreaterThanOrEqual(
        originalUpdatedAt.getTime(),
      );
    });
  });

  describe('markBlocked', () => {
    it('sets status to blocked', () => {
      const company = Company.create(
        {
          legalName: 'Test Company',
          taxId: VALID_CNPJ,
          taxRegime: 'MEI',
          municipalityCode: '3550308',
        },
        'tenant-123',
      );

      company.markBlocked();

      expect(company.status).toBe('blocked');
    });
  });

  describe('update', () => {
    it('updates fields and increments updatedAt', () => {
      const company = Company.create(
        {
          legalName: 'Old Name',
          taxId: VALID_CNPJ,
          taxRegime: 'MEI',
          municipalityCode: '3550308',
        },
        'tenant-123',
      );
      const originalUpdatedAt = company.updatedAt;

      company.update({
        legalName: 'New Name',
        tradeName: 'New Trade Name',
      });

      expect(company.legalName).toBe('New Name');
      expect(company.tradeName).toBe('New Trade Name');
      expect(company.updatedAt.getTime()).toBeGreaterThanOrEqual(
        originalUpdatedAt.getTime(),
      );
    });

    it('only updates provided fields', () => {
      const company = Company.create(
        {
          legalName: 'Original Name',
          taxId: VALID_CNPJ,
          taxRegime: 'MEI',
          municipalityCode: '3550308',
          tradeName: 'Original Trade',
        },
        'tenant-123',
      );

      company.update({ tradeName: 'Updated Trade' });

      expect(company.legalName).toBe('Original Name');
      expect(company.tradeName).toBe('Updated Trade');
    });

    it('trims updated strings', () => {
      const company = Company.create(
        {
          legalName: 'Test Company',
          taxId: VALID_CNPJ,
          taxRegime: 'MEI',
          municipalityCode: '3550308',
        },
        'tenant-123',
      );

      company.update({
        tradeName: '  Trimmed Trade  ',
        address: { city: '  Sao Paulo  ' },
      });

      expect(company.tradeName).toBe('Trimmed Trade');
      expect(company.addressCity).toBe('Sao Paulo');
    });

    it('ignores regime fields on update (regime lives on the fiscal profile)', () => {
      const company = Company.create(
        {
          legalName: 'Test Company',
          taxId: VALID_CNPJ,
          taxRegime: 'MEI',
          municipalityCode: '3550308',
        },
        'tenant-123',
      );
      const before = company.toSnapshot();

      company.update({
        taxRegime: 'Lucro Real',
        simpleNational: true,
        specialRegime: '1',
      });

      const after = company.toSnapshot();
      expect(after).not.toHaveProperty('taxRegime');
      expect({ ...after, updatedAt: null }).toEqual({
        ...before,
        updatedAt: null,
      });
    });
  });

  describe('markDeleted', () => {
    it('soft deletes by setting deletedAt', () => {
      const company = Company.create(
        {
          legalName: 'Test Company',
          taxId: VALID_CNPJ,
          taxRegime: 'MEI',
          municipalityCode: '3550308',
        },
        'tenant-123',
      );

      expect(company.deletedAt).toBeUndefined();
      expect(company.isDeleted).toBe(false);

      company.markDeleted();

      expect(company.deletedAt).toBeInstanceOf(Date);
      expect(company.isDeleted).toBe(true);
    });
  });

  describe('pointToCertificate', () => {
    it('starts without a certificate, points to one and clears it', () => {
      const company = Company.create(
        {
          legalName: 'Empresa Teste',
          taxId: VALID_CNPJ,
          taxRegime: 'Simples Nacional',
        },
        'tenant-1',
      );
      expect(company.certificateId).toBeNull();
      company.pointToCertificate('cert-1');
      expect(company.certificateId).toBe('cert-1');
      expect(company.toSnapshot().certificateId).toBe('cert-1');
      company.pointToCertificate(null);
      expect(company.certificateId).toBeNull();
    });
  });

  describe('reconstitute', () => {
    it('reconstitutes from props without validation', () => {
      const props = {
        id: 'company-id',
        tenantId: 'tenant-123',
        legalName: 'Reconstituted Company',
        taxId: '22334455000182',
        municipalityCode: '3550308',
        certificateId: null,
        environment: 'live' as const,
        status: 'ready' as const,
        fiscalSchemaVersion: 'v2_02',
        dpsSeries: '1',
        proxyStatus: 'unknown' as const,
        proxyCheckedAt: null,
        proxyLastError: null,
        createdAt: new Date('2024-01-01'),
        updatedAt: new Date('2024-01-02'),
      };

      const company = Company.reconstitute(props);

      expect(company.id).toBe('company-id');
      expect(company.legalName).toBe('Reconstituted Company');
      expect(company.status).toBe('ready');
    });
  });

  describe('isReady', () => {
    it('returns true only when status is ready', () => {
      const company = Company.create(
        {
          legalName: 'Test Company',
          taxId: VALID_CNPJ,
          taxRegime: 'MEI',
          municipalityCode: '3550308',
          municipalReg: 'INSCRICAO123',
        },
        'tenant-123',
      );

      expect(company.isReady).toBe(false);

      company.markReady();
      expect(company.isReady).toBe(true);

      company.markBlocked();
      expect(company.isReady).toBe(false);
    });
  });

  describe('municipal registration in the DPS', () => {
    const make = (extra: Record<string, unknown> = {}) =>
      Company.create(
        {
          legalName: 'X',
          taxId: VALID_CNPJ,
          taxRegime: 'MEI',
          municipalityCode: '3550308',
          municipalReg: '12345',
          ...extra,
        },
        't',
      );

    it('is not sent by default, even when the company has one', () => {
      const company = make();
      expect(company.municipalReg).toBe('12345');
      expect(company.sendMunicipalReg).toBe(false);
      expect(company.municipalRegForDps).toBeUndefined();
    });

    it('is sent only after the company opts in', () => {
      const company = make({ sendMunicipalReg: true });
      expect(company.municipalRegForDps).toBe('12345');
      company.update({ sendMunicipalReg: false });
      expect(company.municipalRegForDps).toBeUndefined();
    });

    it('sends nothing when opted in without a registration', () => {
      expect(
        make({ municipalReg: undefined, sendMunicipalReg: true })
          .municipalRegForDps,
      ).toBeUndefined();
    });

    it('turns the option off when the registration is removed', () => {
      const company = make({ sendMunicipalReg: true });
      company.update({ municipalReg: null });
      expect(company.sendMunicipalReg).toBe(false);
      expect(company.municipalRegForDps).toBeUndefined();
    });
  });

  describe('getMissingForReady', () => {
    it('does not ask for a municipal registration', () => {
      const company = Company.create(
        {
          legalName: 'Test Company',
          taxId: VALID_CNPJ,
          taxRegime: 'MEI',
          municipalityCode: '3550308',
          environment: 'live',
        },
        'tenant-123',
      );

      expect(company.getMissingForReady()).not.toContain(
        'municipal_registration',
      );
    });

    it('returns empty array when all required fields present', () => {
      const company = Company.create(
        {
          legalName: 'Test Company',
          taxId: VALID_CNPJ,
          taxRegime: 'MEI',
          municipalityCode: '3550308',
          municipalReg: 'VALID_REG',
        },
        'tenant-123',
      );

      expect(company.getMissingForReady()).toHaveLength(0);
    });
  });

  describe('toSnapshot', () => {
    it('returns all props', () => {
      const company = Company.create(
        {
          legalName: 'Test Company',
          taxId: VALID_CNPJ,
          taxRegime: 'MEI',
          municipalityCode: '3550308',
        },
        'tenant-123',
      );

      const snapshot = company.toSnapshot();

      expect(snapshot.id).toBe(company.id);
      expect(snapshot.tenantId).toBe('tenant-123');
      expect(snapshot.legalName).toBe('Test Company');
      expect(snapshot.taxId).toBe(VALID_CNPJ);
      expect(snapshot.status).toBe('pending_setup');
    });

    it('returns a copy, not the original props', () => {
      const company = Company.create(
        {
          legalName: 'Test Company',
          taxId: VALID_CNPJ,
          taxRegime: 'MEI',
          municipalityCode: '3550308',
        },
        'tenant-123',
      );

      const snapshot = company.toSnapshot();
      snapshot.legalName = 'Modified';

      expect(company.legalName).toBe('Test Company');
    });
  });

  describe('getSetupGaps', () => {
    it('does not require municipalReg for live', () => {
      const company = Company.create(
        {
          legalName: 'X',
          taxId: VALID_CNPJ,
          taxRegime: 'MEI',
          municipalityCode: '3550308',
          environment: 'live',
        },
        't',
      );
      expect(company.getSetupGaps()).toEqual([]);
    });
    it('returns empty for live with municipalReg', () => {
      const company = Company.create(
        {
          legalName: 'X',
          taxId: VALID_CNPJ,
          taxRegime: 'MEI',
          municipalityCode: '3550308',
          municipalReg: '123456',
          environment: 'live',
        },
        't',
      );
      expect(company.getSetupGaps()).toHaveLength(0);
    });
    it('returns empty for test without municipalReg', () => {
      const company = Company.create(
        {
          legalName: 'X',
          taxId: VALID_CNPJ,
          taxRegime: 'MEI',
          municipalityCode: '3550308',
          environment: 'test',
        },
        't',
      );
      expect(company.getSetupGaps()).toHaveLength(0);
    });
  });

  describe('recomputeStatus', () => {
    it('sets ready when gaps empty and hasActiveCertificate', () => {
      const company = Company.create(
        {
          legalName: 'X',
          taxId: VALID_CNPJ,
          taxRegime: 'MEI',
          municipalityCode: '3550308',
          municipalReg: '123',
          environment: 'live',
        },
        't',
      );
      company.recomputeStatus(true);
      expect(company.status).toBe('ready');
    });
    it('sets pending_setup when has gaps', () => {
      const company = Company.create(
        {
          legalName: 'X',
          taxId: VALID_CNPJ,
          taxRegime: 'MEI',
          municipalityCode: '',
          environment: 'live',
        },
        't',
      );
      company.recomputeStatus(true);
      expect(company.status).toBe('pending_setup');
    });
    it('sets pending_setup when no cert', () => {
      const company = Company.create(
        {
          legalName: 'X',
          taxId: VALID_CNPJ,
          taxRegime: 'MEI',
          municipalityCode: '3550308',
          municipalReg: '123',
          environment: 'live',
        },
        't',
      );
      company.recomputeStatus(false);
      expect(company.status).toBe('pending_setup');
    });
    it('does NOT override blocked', () => {
      const company = Company.create(
        {
          legalName: 'X',
          taxId: VALID_CNPJ,
          taxRegime: 'MEI',
          municipalityCode: '3550308',
          municipalReg: '123',
          environment: 'live',
        },
        't',
      );
      company.markBlocked();
      company.recomputeStatus(true);
      expect(company.status).toBe('blocked');
    });
  });

  describe('update with municipalReg null', () => {
    it('clears municipalReg when null', () => {
      const company = Company.create(
        {
          legalName: 'X',
          taxId: VALID_CNPJ,
          taxRegime: 'MEI',
          municipalityCode: '3550308',
          municipalReg: '123',
        },
        't',
      );
      company.update({ municipalReg: null });
      expect(company.municipalReg).toBeUndefined();
    });
    it('throws when municipalReg is blank', () => {
      const company = Company.create(
        { legalName: 'X', taxId: VALID_CNPJ, taxRegime: 'MEI' },
        't',
      );
      expect(() => company.update({ municipalReg: '  ' })).toThrow('blank');
    });
  });

  describe('normalizeTaxId on create', () => {
    it('normalizes CNPJ with punctuation', () => {
      const company = Company.create(
        { legalName: 'X', taxId: '11.222.333/0001-81', taxRegime: 'MEI' },
        't',
      );
      expect(company.taxId).toBe(VALID_CNPJ);
    });
  });

  describe('DPS series and proxy status', () => {
    const make = (dpsSeries?: string) =>
      Company.create(
        {
          legalName: 'Acme',
          taxId: VALID_CNPJ,
          taxRegime: 'Simples Nacional',
          dpsSeries,
        },
        'tenant-123',
      );

    it('a new company numbers in series 1 and has an unknown proxy status', () => {
      const company = make();
      expect(company.dpsSeries).toBe('1');
      expect(company.proxyStatus).toBe('unknown');
      expect(company.proxyCheckedAt).toBeNull();
      expect(company.proxyLastError).toBeNull();
    });

    it('takes the series given on create', () => {
      expect(make('7').dpsSeries).toBe('7');
    });

    it('pointing to a different certificate clears the proxy verdict', () => {
      const company = Company.reconstitute({
        ...make().toSnapshot(),
        certificateId: 'cert-1',
        proxyStatus: 'problem',
        proxyCheckedAt: new Date(),
        proxyLastError: 'sem procuracao',
      });
      company.pointToCertificate('cert-2');
      expect(company.proxyStatus).toBe('unknown');
      expect(company.proxyCheckedAt).toBeNull();
      expect(company.proxyLastError).toBeNull();
    });

    it('pointing to the same certificate keeps the proxy verdict', () => {
      const checked = new Date();
      const company = Company.reconstitute({
        ...make().toSnapshot(),
        certificateId: 'cert-1',
        proxyStatus: 'ok',
        proxyCheckedAt: checked,
      });
      company.pointToCertificate('cert-1');
      expect(company.proxyStatus).toBe('ok');
      expect(company.proxyCheckedAt).toBe(checked);
    });
  });
});
