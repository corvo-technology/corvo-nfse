import { plainToInstance } from 'class-transformer';
import { CreateInvoiceDto } from '../http/invoice.dto';
import { FiscalValidationError } from '@/shared/fiscal/fiscal-validation-error';
import { InvoiceDomainService } from './invoice-domain.service';

function validDto(overrides: Record<string, unknown> = {}) {
  return {
    companyId: '01927de2-1234-7890-abcd-ef0123456789',
    customer: {
      name: 'Cliente',
      taxId: '529.982.247-25',
      email: 'cliente@example.com',
    },
    service: {
      code: '010101',
      municipalityCode: '3550308',
      description: 'Serviço',
    },
    amount: 100.5,
    competenceDate: '2026-01-01',
    options: { email: { send: true } },
    ...overrides,
  };
}

describe('InvoiceDomainService', () => {
  let service: InvoiceDomainService;

  beforeEach(() => {
    service = new InvoiceDomainService();
  });

  describe('normalizeAndValidate', () => {
    const defaults = { code: '010101', municipalityCode: '3550308' };

    it('requires the service object even with company defaults', () => {
      expect(() =>
        service.normalizeAndValidate(
          validDto({ service: undefined }),
          'test',
          defaults,
        ),
      ).toThrow(FiscalValidationError);
    });

    it('inherits company fiscal defaults', () => {
      const result = service.normalizeAndValidate(
        validDto({ service: { description: 'Serviço' } }),
        'test',
        defaults,
      );
      expect(result.service).toEqual({ ...defaults, description: 'Serviço' });
    });

    it('allows overriding code and municipality for one invoice', () => {
      const result = service.normalizeAndValidate(
        validDto({ service: { code: '010201', municipalityCode: '3170206' } }),
        'test',
        defaults,
      );
      expect(result.service.code).toBe('010201');
      expect(result.service.municipalityCode).toBe('3170206');
    });

    it.each([null, '', '06990', 'invalid'])(
      'does not replace invalid explicit service code %p with defaults',
      (code) => {
        expect(() =>
          service.normalizeAndValidate(
            validDto({ service: { code } }),
            'test',
            defaults,
          ),
        ).toThrow(FiscalValidationError);
      },
    );

    it.each([null, '', '123', 'invalid'])(
      'does not replace invalid explicit municipality %p with defaults',
      (municipalityCode) => {
        expect(() =>
          service.normalizeAndValidate(
            validDto({ service: { municipalityCode } }),
            'test',
            defaults,
          ),
        ).toThrow(FiscalValidationError);
      },
    );

    it('reports missing code when neither the invoice nor company provides it', () => {
      try {
        service.normalizeAndValidate(validDto({ service: {} }), 'test', {
          municipalityCode: defaults.municipalityCode,
        });
        throw new Error('Expected validation failure');
      } catch (error) {
        expect(error).toBeInstanceOf(FiscalValidationError);
        expect((error as FiscalValidationError).issues).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              field: 'service.code',
              code: 'required',
            }),
          ]),
        );
      }
    });
    it('normalizes valid input', () => {
      const result = service.normalizeAndValidate(validDto(), 'live');
      expect(result.customer?.taxId).toBe('52998224725');
      expect(result.customer?.taxIdKind).toBe('CPF');
      expect(result.amount).toBe(100.5);
      expect(result.service.code).toBe('010101');
    });

    it('parses CNPJ correctly', () => {
      const result = service.normalizeAndValidate(
        validDto({
          customer: {
            name: 'X',
            taxId: '11.222.333/0001-81',
            email: 'x@example.com',
          },
        }),
        'test',
      );
      expect(result.customer?.taxId).toBe('11222333000181');
      expect(result.customer?.taxIdKind).toBe('CNPJ');
    });

    it('normalizes address state to UF', () => {
      const result = service.normalizeAndValidate(
        validDto({
          customer: {
            name: 'X',
            taxId: '529.982.247-25',
            email: 'x@example.com',
            address: { city: 'Sao Paulo', state: 'sp' },
          },
        }),
        'test',
      );
      expect(result.customer?.address.state).toBe('SP');
    });

    it('throws FiscalValidationError for invalid taxId', () => {
      expect(() =>
        service.normalizeAndValidate(
          validDto({ customer: { name: 'X', taxId: '00000000000' } }),
          'test',
        ),
      ).toThrow(FiscalValidationError);
    });

    it('throws for incomplete address (city without state)', () => {
      expect(() =>
        service.normalizeAndValidate(
          validDto({
            customer: {
              name: 'X',
              taxId: '529.982.247-25',
              address: { city: 'Sao Paulo' },
            },
          }),
          'test',
        ),
      ).toThrow(FiscalValidationError);
    });

    it('throws for incomplete address (state without city)', () => {
      expect(() =>
        service.normalizeAndValidate(
          validDto({
            customer: {
              name: 'X',
              taxId: '529.982.247-25',
              address: { state: 'SP' },
            },
          }),
          'test',
        ),
      ).toThrow(FiscalValidationError);
    });

    it('throws for invalid service.code (not 6 digits)', () => {
      expect(() =>
        service.normalizeAndValidate(
          validDto({ service: { code: '12345' } }),
          'test',
        ),
      ).toThrow(FiscalValidationError);
      expect(() =>
        service.normalizeAndValidate(
          validDto({ service: { code: '1234567' } }),
          'test',
        ),
      ).toThrow(FiscalValidationError);
    });

    it('throws for invalid municipalityCode (not 7 digits)', () => {
      expect(() =>
        service.normalizeAndValidate(
          validDto({
            service: { code: '010101', municipalityCode: '530010' },
          }),
          'test',
        ),
      ).toThrow(FiscalValidationError);
    });

    it('throws for amount with more than 2 decimal places', () => {
      expect(() =>
        service.normalizeAndValidate(validDto({ amount: 100.999 }), 'test'),
      ).toThrow(FiscalValidationError);
    });

    it('throws for negative amount', () => {
      expect(() =>
        service.normalizeAndValidate(validDto({ amount: -10 }), 'test'),
      ).toThrow(FiscalValidationError);
    });

    it('throws for amount exceeding ceiling', () => {
      expect(() =>
        service.normalizeAndValidate(validDto({ amount: 10000000000 }), 'test'),
      ).toThrow(FiscalValidationError);
    });

    it('throws for future competenceDate', () => {
      const future = new Date();
      future.setFullYear(future.getFullYear() + 1);
      expect(() =>
        service.normalizeAndValidate(
          validDto({ competenceDate: future.toISOString() }),
          'test',
        ),
      ).toThrow(FiscalValidationError);
    });

    it('does not throw for missing email when email.send=false', () => {
      expect(() =>
        service.normalizeAndValidate(
          validDto({ options: { email: { send: false } } }),
          'test',
        ),
      ).not.toThrow();
    });

    it('throws for missing email when email.send=true', () => {
      expect(() =>
        service.normalizeAndValidate(
          validDto({
            customer: { name: 'X', taxId: '529.982.247-25' },
            options: { email: { send: true } },
          }),
          'test',
        ),
      ).toThrow(FiscalValidationError);
    });

    it('groups all issues in FiscalValidationError', () => {
      try {
        service.normalizeAndValidate({} as any, 'test');
      } catch (e) {
        expect(e).toBeInstanceOf(FiscalValidationError);
        expect((e as FiscalValidationError).issues.length).toBeGreaterThan(1);
      }
    });

    it('does not echo customer-sent taxId in error message', () => {
      try {
        service.normalizeAndValidate(
          validDto({
            customer: { name: 'X', taxId: '11.222.333/0001-80' },
          }),
          'test',
        );
      } catch (e) {
        expect(e).toBeInstanceOf(FiscalValidationError);
        expect(
          JSON.stringify((e as FiscalValidationError).issues),
        ).not.toContain('11.222.333');
      }
    });
  });
});

describe('InvoiceDomainService — optional customer, discount and fiscal input', () => {
  let service: InvoiceDomainService;
  const defaults = { code: '010101', municipalityCode: '3550308' };

  beforeEach(() => {
    service = new InvoiceDomainService();
  });

  describe('customer opcional', () => {
    it('treats a missing customer as consumer with customer null', () => {
      const result = service.normalizeAndValidate(
        validDto({ customer: undefined, options: {} }),
        'test',
        defaults,
      );
      expect(result.customer).toBeNull();
    });

    it('treats an empty customer object as consumer with customer null', () => {
      const result = service.normalizeAndValidate(
        validDto({ customer: {}, options: {} }),
        'test',
        defaults,
      );
      expect(result.customer).toBeNull();
    });

    it('fills only absent fields for a partial customer with taxId', () => {
      const result = service.normalizeAndValidate(
        validDto({
          customer: { taxId: '529.982.247-25' },
          options: {},
        }),
        'test',
        defaults,
      );
      expect(result.customer).toMatchObject({
        name: 'Consumidor',
        taxId: '52998224725',
        taxIdKind: 'CPF',
      });
      // No address informed: nothing is invented (never "SIM"/"SS").
      expect(result.customer?.address.city).toBeUndefined();
      expect(result.customer?.address.state).toBeUndefined();
    });

    it('keeps the city and state that were informed', () => {
      const result = service.normalizeAndValidate(
        validDto({
          customer: {
            taxId: '529.982.247-25',
            address: { city: ' Curitiba ', state: 'pr' },
          },
          options: {},
        }),
        'test',
        defaults,
      );
      expect(result.customer?.address).toMatchObject({
        city: 'Curitiba',
        state: 'PR',
      });
    });

    it.each([
      { name: 'Ana' },
      { email: 'ana@example.com' },
      { address: { city: 'São Paulo', state: 'SP' } },
    ])('requires the taxId when a customer is sent (%o)', (customer) => {
      try {
        service.normalizeAndValidate(
          validDto({ customer, options: {} }),
          'test',
          defaults,
        );
        throw new Error('expected a FiscalValidationError');
      } catch (error) {
        expect(error).toBeInstanceOf(FiscalValidationError);
        expect((error as FiscalValidationError).issues).toContainEqual(
          expect.objectContaining({
            field: 'customer.taxId',
            code: 'required',
          }),
        );
      }
    });

    it('keeps the name optional when the taxId is present', () => {
      const result = service.normalizeAndValidate(
        validDto({ customer: { taxId: '529.982.247-25' }, options: {} }),
        'test',
        defaults,
      );
      expect(result.customer?.taxId).toBe('52998224725');
      expect(result.customer?.taxIdKind).toBe('CPF');
    });

    it('still rejects an invalid taxId when present', () => {
      try {
        service.normalizeAndValidate(
          validDto({ customer: { taxId: '00000000000' }, options: {} }),
          'test',
          defaults,
        );
        throw new Error('Expected validation failure');
      } catch (error) {
        expect(error).toBeInstanceOf(FiscalValidationError);
        expect((error as FiscalValidationError).issues).toContainEqual(
          expect.objectContaining({
            field: 'customer.taxId',
            code: 'invalid_tax_id',
          }),
        );
      }
    });
  });

  describe('discount', () => {
    it('accepts a discount up to the gross amount', () => {
      const result = service.normalizeAndValidate(
        validDto({ amount: 1000, discount: 100.25 }),
        'test',
        defaults,
      );
      expect(result.discount).toBe(100.25);
    });

    it('accepts a discount equal to the gross amount', () => {
      const result = service.normalizeAndValidate(
        validDto({ amount: 1000, discount: 1000 }),
        'test',
        defaults,
      );
      expect(result.discount).toBe(1000);
    });

    it('rejects a negative discount with out_of_range', () => {
      try {
        service.normalizeAndValidate(
          validDto({ amount: 1000, discount: -1 }),
          'test',
          defaults,
        );
        throw new Error('Expected validation failure');
      } catch (error) {
        expect(error).toBeInstanceOf(FiscalValidationError);
        expect((error as FiscalValidationError).issues).toContainEqual(
          expect.objectContaining({
            field: 'discount',
            code: 'out_of_range',
          }),
        );
      }
    });

    it('rejects a discount greater than the gross amount with out_of_range', () => {
      try {
        service.normalizeAndValidate(
          validDto({ amount: 1000, discount: 1000.01 }),
          'test',
          defaults,
        );
        throw new Error('Expected validation failure');
      } catch (error) {
        expect(error).toBeInstanceOf(FiscalValidationError);
        expect((error as FiscalValidationError).issues).toContainEqual(
          expect.objectContaining({
            field: 'discount',
            code: 'out_of_range',
          }),
        );
      }
    });

    it('rejects a discount with more than two decimal places', () => {
      try {
        service.normalizeAndValidate(
          validDto({ amount: 1000, discount: 100.999 }),
          'test',
          defaults,
        );
        throw new Error('Expected validation failure');
      } catch (error) {
        expect(error).toBeInstanceOf(FiscalValidationError);
        expect((error as FiscalValidationError).issues).toContainEqual(
          expect.objectContaining({
            field: 'discount',
            code: 'invalid_decimal_places',
          }),
        );
      }
    });
  });

  describe('deduction', () => {
    const issuesOf = (dto: ReturnType<typeof validDto>) => {
      try {
        service.normalizeAndValidate(dto, 'test', defaults);
      } catch (error) {
        expect(error).toBeInstanceOf(FiscalValidationError);
        return (error as FiscalValidationError).issues;
      }
      throw new Error('Expected validation failure');
    };

    it('accepts a deduction below the amount and normalizes it', () => {
      const result = service.normalizeAndValidate(
        validDto({ amount: 100, deduction: 40 }),
        'test',
        defaults,
      );
      expect(result.deduction).toBe(40);
    });

    it('accepts a deduction below the amount minus the discount', () => {
      const result = service.normalizeAndValidate(
        validDto({ amount: 100, discount: 10, deduction: 89.99 }),
        'test',
        defaults,
      );
      expect(result.deduction).toBe(89.99);
    });

    it('treats a zero deduction as no deduction', () => {
      const result = service.normalizeAndValidate(
        validDto({ amount: 100, deduction: 0 }),
        'test',
        defaults,
      );
      expect(result.deduction).toBeUndefined();
    });

    it('leaves the deduction undefined when it is omitted', () => {
      const result = service.normalizeAndValidate(
        validDto({ amount: 100 }),
        'test',
        defaults,
      );
      expect(result.deduction).toBeUndefined();
    });

    it('rejects a negative deduction with out_of_range', () => {
      expect(issuesOf(validDto({ amount: 100, deduction: -1 }))).toContainEqual(
        expect.objectContaining({ field: 'deduction', code: 'out_of_range' }),
      );
    });

    it('rejects a deduction equal to the amount', () => {
      expect(
        issuesOf(validDto({ amount: 100, deduction: 100 })),
      ).toContainEqual(
        expect.objectContaining({ field: 'deduction', code: 'out_of_range' }),
      );
    });

    it('rejects a deduction that leaves nothing after the discount', () => {
      expect(
        issuesOf(validDto({ amount: 100, discount: 10, deduction: 90 })),
      ).toContainEqual(
        expect.objectContaining({ field: 'deduction', code: 'out_of_range' }),
      );
    });

    it('rejects a deduction with more than two decimal places', () => {
      expect(
        issuesOf(validDto({ amount: 100, deduction: 10.999 })),
      ).toContainEqual(
        expect.objectContaining({
          field: 'deduction',
          code: 'invalid_decimal_places',
        }),
      );
    });
  });

  describe('service.fiscal passthrough', () => {
    it('passes fiscal input and serviceProfileId through without interpretation', () => {
      const fiscal = {
        nbsCode: '010101001',
        cst: '001',
        classCode: '010601',
        operationIndicator: '000001',
      };
      const serviceProfileId = '01927de2-1234-7890-abcd-ef0123456789';
      const result = service.normalizeAndValidate(
        validDto({
          service: {
            code: '010101',
            municipalityCode: '3550308',
            description: 'Serviço',
            fiscal,
            serviceProfileId,
          },
        }),
        'test',
        defaults,
      );
      expect(result.service.fiscal).toEqual(fiscal);
      expect(result.service.serviceProfileId).toBe(serviceProfileId);
    });

    it('leaves fiscal undefined when not provided', () => {
      const result = service.normalizeAndValidate(validDto(), 'test', defaults);
      expect(result.service.fiscal).toBeUndefined();
      expect(result.service.serviceProfileId).toBeUndefined();
    });
  });
});

describe('SCHEDULE calendar days', () => {
  const input = (date: string, type = 'SCHEDULE') => ({
    ...plainToInstance(
      CreateInvoiceDto,
      validDto({ competenceDate: date, options: { type } }),
    ),
    companyId: '01927de2-1234-7890-abcd-ef0123456789',
  });
  beforeEach(() =>
    jest.useFakeTimers().setSystemTime(new Date('2026-10-13T12:00:00Z')),
  );
  afterEach(() => jest.useRealTimers());

  it('preserves IMMEDIATE future-date rejection', () => {
    expect(() =>
      new InvoiceDomainService().normalizeAndValidate(
        input('2026-10-14', 'IMMEDIATE'),
        'test',
      ),
    ).toThrow(FiscalValidationError);
  });
  it('rejects tomorrow in São Paulo even when it is already that UTC day (evening)', () => {
    jest.setSystemTime(new Date('2026-10-14T01:00:00Z')); // 22:00 of 13/10 in São Paulo
    expect(() =>
      new InvoiceDomainService().normalizeAndValidate(
        input('2026-10-14', 'IMMEDIATE'),
        'test',
      ),
    ).toThrow(FiscalValidationError);
  });
  it('accepts today in São Paulo as the competence date', () => {
    jest.setSystemTime(new Date('2026-10-14T01:00:00Z'));
    expect(
      new InvoiceDomainService().normalizeAndValidate(
        input('2026-10-13', 'IMMEDIATE'),
        'test',
      ).competenceDate,
    ).toEqual(new Date('2026-10-13'));
  });
  it('rejects a competence date 4 days ahead on an immediate invoice with future_date', () => {
    try {
      new InvoiceDomainService().normalizeAndValidate(
        input('2026-10-17', 'IMMEDIATE'),
        'test',
      );
      throw new Error('should have thrown');
    } catch (e) {
      expect((e as FiscalValidationError).issues[0].code).toBe('future_date');
    }
  });
  it('releases tomorrow at local midnight', () => {
    expect(
      new InvoiceDomainService()
        .normalizeAndValidate(input('2026-10-14'), 'test')
        .scheduledFor?.toISOString(),
    ).toBe('2026-10-14T12:00:00.000Z');
  });
  it.each(['2026-10-13', '2026-10-12'])(
    'treats today/past %s as immediate',
    (date) => {
      expect(
        new InvoiceDomainService().normalizeAndValidate(input(date), 'test')
          .scheduledFor,
      ).toBeUndefined();
    },
  );
  it('schedules the next local day during the UTC/local boundary', () => {
    jest.setSystemTime(new Date('2026-10-13T02:00:00Z'));
    expect(
      new InvoiceDomainService()
        .normalizeAndValidate(input('2026-10-13'), 'test')
        .scheduledFor?.toISOString(),
    ).toBe('2026-10-13T12:00:00.000Z');
    expect(
      new InvoiceDomainService().normalizeAndValidate(
        input('2026-10-12'),
        'test',
      ).scheduledFor,
    ).toBeUndefined();
  });
  it('accepts the inclusive default 30 calendar-day horizon', () => {
    expect(
      new InvoiceDomainService()
        .normalizeAndValidate(input('2026-11-12'), 'test')
        .scheduledFor?.toISOString(),
    ).toBe('2026-11-12T12:00:00.000Z');
  });
  it('rejects the day after the default horizon', () => {
    expect(() =>
      new InvoiceDomainService().normalizeAndValidate(
        input('2026-11-13'),
        'test',
      ),
    ).toThrow(FiscalValidationError);
  });
  it.each([
    [15, '2026-10-29'],
    [30, '2026-11-13'],
  ])('rejects beyond the %s day horizon', (days, date) => {
    try {
      new InvoiceDomainService(days).normalizeAndValidate(input(date), 'test');
      throw new Error('Expected validation failure');
    } catch (error) {
      expect(error).toBeInstanceOf(FiscalValidationError);
      if (!(error instanceof FiscalValidationError)) throw error;
      expect(error.issues).toContainEqual(
        expect.objectContaining({
          field: 'competenceDate',
          code: 'schedule_horizon_exceeded',
        }),
      );
    }
  });
  it('accepts the exact configured calendar horizon at the UTC boundary', () => {
    jest.setSystemTime(new Date('2026-10-13T02:00:00Z'));
    expect(
      new InvoiceDomainService(30)
        .normalizeAndValidate(input('2026-11-11'), 'test')
        .scheduledFor?.toISOString(),
    ).toBe('2026-11-11T12:00:00.000Z');
  });
});

describe('InvoiceDomainService complementary info', () => {
  const service = new InvoiceDomainService();
  const issuesOf = (overrides: Record<string, unknown>) => {
    try {
      service.normalizeAndValidate(validDto(overrides), 'live');
    } catch (error) {
      if (error instanceof FiscalValidationError) return error.issues;
      throw error;
    }
    return [];
  };

  it('keeps the purchase order and the notes, trimmed', () => {
    const result = service.normalizeAndValidate(
      validDto({
        purchaseOrder: '  PO-4521 ',
        notes: ' Ref. contrato 12\nParcela 2 de 3 ',
      }),
      'live',
    );
    expect(result.service.purchaseOrder).toBe('PO-4521');
    expect(result.service.notes).toBe('Ref. contrato 12\nParcela 2 de 3');
  });

  it('drops blank values, so the group never reaches the DPS empty', () => {
    const result = service.normalizeAndValidate(
      validDto({ purchaseOrder: '   ', notes: '' }),
      'live',
    );
    expect(result.service.purchaseOrder).toBeUndefined();
    expect(result.service.notes).toBeUndefined();
  });

  it('rejects values above the DPS limits (xPed 60, xInfComp 2000)', () => {
    expect(issuesOf({ purchaseOrder: 'x'.repeat(61) })).toEqual([
      expect.objectContaining({ field: 'purchaseOrder', code: 'too_long' }),
    ]);
    expect(issuesOf({ notes: 'x'.repeat(2001) })).toEqual([
      expect.objectContaining({ field: 'notes', code: 'too_long' }),
    ]);
    expect(
      issuesOf({ purchaseOrder: 'x'.repeat(60), notes: 'x'.repeat(2000) }),
    ).toEqual([]);
  });

  it('rejects control characters and a line break in the purchase order', () => {
    expect(issuesOf({ purchaseOrder: 'PO\n4521' })).toEqual([
      expect.objectContaining({ field: 'purchaseOrder', code: 'invalid' }),
    ]);
    expect(issuesOf({ notes: 'texto\u0000oculto' })).toEqual([
      expect.objectContaining({ field: 'notes', code: 'invalid' }),
    ]);
  });

  it('rejects a value that is not text', () => {
    expect(issuesOf({ purchaseOrder: 4521 })).toEqual([
      expect.objectContaining({ field: 'purchaseOrder', code: 'invalid_type' }),
    ]);
  });
});

const validForeignTrade = (over: Record<string, unknown> = {}) => ({
  serviceMode: '1',
  relationship: '0',
  currency: '220',
  amountInCurrency: 1500.5,
  supportMechanismProvider: '01',
  supportMechanismTaker: '01',
  temporaryGoodsMovement: '1',
  ...over,
});

describe('InvoiceDomainService foreign customer', () => {
  const service = new InvoiceDomainService();
  const foreign = (over: Record<string, unknown> = {}) => ({
    taxId: '12-3456789',
    country: 'us',
    postalCode: '94105',
    city: 'San Francisco',
    region: 'CA',
    street: '1 Market St',
    number: '100',
    district: 'SoMa',
    ...over,
  });
  // No email delivery here: these cases are about who the customer is.
  const dtoWith = (customer: Record<string, unknown>) =>
    validDto({
      customer,
      options: undefined,
      service: {
        code: '010101',
        municipalityCode: '3550308',
        description: 'Serviço',
        foreignTrade: validForeignTrade(),
      },
    });
  const issuesOf = (customer: Record<string, unknown>) => {
    try {
      service.normalizeAndValidate(dtoWith(customer), 'live');
    } catch (error) {
      if (error instanceof FiscalValidationError) return error.issues;
      throw error;
    }
    return [];
  };

  it('accepts a customer abroad identified by its tax id, without CPF or CNPJ', () => {
    const result = service.normalizeAndValidate(
      dtoWith({
        name: ' Acme Inc. ',
        email: 'ap@acme.test',
        foreign: foreign(),
      }),
      'live',
    );
    expect(result.customer).toMatchObject({
      name: 'Acme Inc.',
      email: 'ap@acme.test',
      foreign: {
        taxId: '12-3456789',
        country: 'US',
        postalCode: '94105',
        city: 'San Francisco',
        region: 'CA',
        street: '1 Market St',
        number: '100',
        district: 'SoMa',
      },
    });
    expect(result.customer?.taxId).toBeUndefined();
  });

  it('accepts a customer without a tax id when the reason is informed', () => {
    const result = service.normalizeAndValidate(
      dtoWith({
        name: 'Acme Inc.',
        foreign: foreign({ taxId: undefined, noTaxIdReason: 'not_required' }),
      }),
      'live',
    );
    expect(result.customer?.foreign).toMatchObject({
      noTaxIdReason: 'not_required',
    });
    expect(result.customer?.foreign?.taxId).toBeUndefined();
  });

  it('requires the name and exactly one of tax id or reason', () => {
    expect(issuesOf({ foreign: foreign() })).toEqual([
      expect.objectContaining({ field: 'customer.name', code: 'required' }),
    ]);
    expect(
      issuesOf({ name: 'Acme', foreign: foreign({ taxId: undefined }) }),
    ).toEqual([
      expect.objectContaining({
        field: 'customer.foreign.taxId',
        code: 'required',
      }),
    ]);
    expect(
      issuesOf({
        name: 'Acme',
        foreign: foreign({ noTaxIdReason: 'exempt' }),
      }),
    ).toEqual([
      expect.objectContaining({
        field: 'customer.foreign.noTaxIdReason',
        code: 'not_allowed',
      }),
    ]);
    expect(
      issuesOf({
        name: 'Acme',
        foreign: foreign({ taxId: undefined, noTaxIdReason: 'none' }),
      }),
    ).toEqual([
      expect.objectContaining({
        field: 'customer.foreign.noTaxIdReason',
        code: 'invalid_option',
      }),
    ]);
  });

  it('never mixes a CPF/CNPJ or a Brazilian address with a customer abroad', () => {
    expect(
      issuesOf({ name: 'Acme', taxId: '529.982.247-25', foreign: foreign() }),
    ).toEqual([
      expect.objectContaining({ field: 'customer.taxId', code: 'not_allowed' }),
    ]);
    expect(
      issuesOf({
        name: 'Acme',
        address: { city: 'São Paulo', state: 'SP' },
        foreign: foreign(),
      }),
    ).toEqual([
      expect.objectContaining({
        field: 'customer.address',
        code: 'not_allowed',
      }),
    ]);
  });

  it('refuses Brazil and unknown countries', () => {
    for (const country of ['BR', 'br', 'QQ', 'USA', '']) {
      expect(issuesOf({ name: 'Acme', foreign: foreign({ country }) })).toEqual(
        [expect.objectContaining({ field: 'customer.foreign.country' })],
      );
    }
  });

  it('requires every address field and respects the DPS limits', () => {
    for (const key of [
      'postalCode',
      'city',
      'region',
      'street',
      'number',
      'district',
    ]) {
      expect(
        issuesOf({ name: 'Acme', foreign: foreign({ [key]: '  ' }) }),
      ).toEqual([
        expect.objectContaining({
          field: `customer.foreign.${key}`,
          code: 'required',
        }),
      ]);
    }
    expect(
      issuesOf({
        name: 'Acme',
        foreign: foreign({ postalCode: 'x'.repeat(12) }),
      }),
    ).toEqual([
      expect.objectContaining({
        field: 'customer.foreign.postalCode',
        code: 'too_long',
      }),
    ]);
    expect(
      issuesOf({ name: 'Acme', foreign: foreign({ taxId: 'x'.repeat(41) }) }),
    ).toEqual([
      expect.objectContaining({
        field: 'customer.foreign.taxId',
        code: 'too_long',
      }),
    ]);
    expect(issuesOf({ name: 'Acme', foreign: 'US' })).toEqual([
      expect.objectContaining({
        field: 'customer.foreign',
        code: 'invalid_type',
      }),
    ]);
  });
});

describe('InvoiceDomainService foreign trade (E0330)', () => {
  const service = new InvoiceDomainService();
  const abroad = {
    name: 'Acme Inc.',
    foreign: {
      taxId: '12-3456789',
      country: 'US',
      postalCode: '94105',
      city: 'San Francisco',
      region: 'CA',
      street: '1 Market St',
      number: '100',
      district: 'SoMa',
    },
  };
  const dto = (
    foreignTrade: unknown,
    customer: Record<string, unknown> = abroad,
  ) =>
    validDto({
      customer,
      options: undefined,
      service: {
        code: '010101',
        municipalityCode: '3550308',
        description: 'Serviço',
        ...(foreignTrade === undefined ? {} : { foreignTrade }),
      },
    });
  const issuesOf = (foreignTrade: unknown, customer = abroad) => {
    try {
      service.normalizeAndValidate(dto(foreignTrade, customer), 'live');
    } catch (error) {
      if (error instanceof FiscalValidationError) return error.issues;
      throw error;
    }
    return [];
  };

  it('answers in Portuguese, naming the fields, when a customer abroad has no foreign trade data', () => {
    const issues = issuesOf(undefined);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({
      field: 'service.foreignTrade',
      code: 'required',
    });
    for (const field of [
      'serviceMode',
      'relationship',
      'currency',
      'amountInCurrency',
      'supportMechanismProvider',
      'supportMechanismTaker',
      'temporaryGoodsMovement',
    ])
      expect(issues[0].message).toContain(`service.foreignTrade.${field}`);
    expect(issues[0].message).toContain('E0330');
  });

  it('keeps a Brazilian customer without foreign trade data as before', () => {
    expect(
      service.normalizeAndValidate(validDto({ options: undefined }), 'live')
        .service.foreignTrade,
    ).toBeUndefined();
  });

  it('normalizes the foreign trade data of a customer abroad', () => {
    const result = service.normalizeAndValidate(
      dto(
        validForeignTrade({
          sendToMdic: '1',
          resultCountry: 'us',
          invoiceNumber: ' 2026001 ',
        }),
      ),
      'live',
    );
    expect(result.service.foreignTrade).toEqual({
      serviceMode: '1',
      relationship: '0',
      currency: '220',
      amountInCurrency: 1500.5,
      supportMechanismProvider: '01',
      supportMechanismTaker: '01',
      temporaryGoodsMovement: '1',
      sendToMdic: '1',
      resultCountry: 'US',
      invoiceNumber: '2026001',
    });
  });

  it('names every missing required field in Portuguese', () => {
    const issues = issuesOf({ serviceMode: '1' });
    expect(issues.map((i) => i.field).sort()).toEqual(
      [
        'service.foreignTrade.relationship',
        'service.foreignTrade.currency',
        'service.foreignTrade.amountInCurrency',
        'service.foreignTrade.supportMechanismProvider',
        'service.foreignTrade.supportMechanismTaker',
        'service.foreignTrade.temporaryGoodsMovement',
      ].sort(),
    );
    expect(issues.every((i) => i.code === 'required')).toBe(true);
    expect(issues[0].message).toMatch(/^Informe /);
  });

  it('refuses the code 0 that the Sefin rejects (E0333, E0341, E0343, E0345)', () => {
    for (const [field, value] of [
      ['serviceMode', '0'],
      ['supportMechanismProvider', '00'],
      ['supportMechanismTaker', '00'],
      ['temporaryGoodsMovement', '0'],
    ] as const)
      expect(issuesOf(validForeignTrade({ [field]: value }))).toEqual([
        expect.objectContaining({
          field: `service.foreignTrade.${field}`,
          code: 'invalid_option',
        }),
      ]);
  });

  it('checks the currency code, the amount and the optional numbers', () => {
    expect(issuesOf(validForeignTrade({ currency: 'USD' }))).toEqual([
      expect.objectContaining({ field: 'service.foreignTrade.currency' }),
    ]);
    for (const amountInCurrency of [0, -1, 10.123, '10'])
      expect(issuesOf(validForeignTrade({ amountInCurrency }))).toEqual([
        expect.objectContaining({
          field: 'service.foreignTrade.amountInCurrency',
        }),
      ]);
    expect(issuesOf(validForeignTrade({ invoiceNumber: 'A1' }))).toEqual([
      expect.objectContaining({ field: 'service.foreignTrade.invoiceNumber' }),
    ]);
    expect(issuesOf(validForeignTrade({ resultCountry: 'ZZZ' }))).toEqual([
      expect.objectContaining({ field: 'service.foreignTrade.resultCountry' }),
    ]);
    expect(issuesOf(validForeignTrade({ sendToMdic: '2' }))).toEqual([
      expect.objectContaining({ field: 'service.foreignTrade.sendToMdic' }),
    ]);
  });

  it('follows the temporary goods movement for the documents (E0352, E0354, E0356)', () => {
    expect(
      issuesOf(validForeignTrade({ temporaryGoodsMovement: '2' })),
    ).toEqual([
      expect.objectContaining({
        field: 'service.foreignTrade.importDeclarationNumber',
        code: 'required',
      }),
    ]);
    expect(
      issuesOf(validForeignTrade({ temporaryGoodsMovement: '3' })),
    ).toEqual([
      expect.objectContaining({
        field: 'service.foreignTrade.exportRegistrationNumber',
        code: 'required',
      }),
    ]);
    expect(
      issuesOf(
        validForeignTrade({
          temporaryGoodsMovement: '1',
          importDeclarationNumber: '123',
        }),
      ),
    ).toEqual([
      expect.objectContaining({
        field: 'service.foreignTrade.temporaryGoodsMovement',
        code: 'not_allowed',
      }),
    ]);
    expect(
      issuesOf(
        validForeignTrade({
          temporaryGoodsMovement: '2',
          importDeclarationNumber: '123456789012345',
        }),
      ),
    ).toEqual([]);
  });

  it('rejects a foreign trade block that is not an object', () => {
    expect(issuesOf('x')).toEqual([
      expect.objectContaining({
        field: 'service.foreignTrade',
        code: 'invalid_type',
      }),
    ]);
  });
});
