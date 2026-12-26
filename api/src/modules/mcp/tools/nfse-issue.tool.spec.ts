import 'reflect-metadata';
import { createNfseIssueHandler, NFSE_ISSUE_TOOL } from './nfse-issue.tool';
import { NFSE_ISSUE_BATCH_TOOL } from './nfse-issue-batch.tool';
import { NFSE_CALCULATE_TOOL } from './nfse-calculate.tool';
import type { AuthContext } from '@/modules/auth/auth-context';

describe('MCP invoice fiscal defaults', () => {
  it('forwards omitted defaults and explicit overrides to the shared invoice service', async () => {
    const emit = jest.fn().mockResolvedValue({
      kind: 'invoice',
      invoice: { id: 'invoice-1', status: 'queued' },
    });
    const handler = createNfseIssueHandler(
      { emit, preview: jest.fn() },
      { findById: jest.fn() },
    );
    const context = {
      tenantId: 'tenant-1',
      executionEnvironment: 'test',
    } as AuthContext;
    const input = {
      company_id: '09947127-2702-4f6d-9da8-cb463608d812',
      customer: { name: 'Cliente', tax_id: '52998224725' },
      services: [{ description: 'Serviço', quantity: 1, unit_price: 100 }],
      competence_date: '2026-01-01',
    };
    await handler(input, context);
    expect(emit).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        service: {
          code: undefined,
          municipalityCode: undefined,
          description: 'Serviço',
        },
      }),
      'tenant-1',
      context,
      undefined,
    );
    await handler(
      { ...input, service_code: '010201', municipality_code: '3170206' },
      context,
    );
    expect(emit).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        service: {
          code: '010201',
          municipalityCode: '3170206',
          description: 'Serviço',
        },
      }),
      'tenant-1',
      context,
      undefined,
    );
  });
});

describe('nfse_issue simple inputs', () => {
  const context = {
    tenantId: 'tenant-1',
    executionEnvironment: 'test',
  } as AuthContext;
  const setup = () => {
    const emit = jest.fn().mockResolvedValue({
      kind: 'invoice',
      invoice: { id: 'invoice-1', accessKey: null, status: 'queued' },
    });
    const handler = createNfseIssueHandler(
      { emit, preview: jest.fn() },
      { findById: jest.fn() },
    );
    return { emit, handler };
  };
  const dtoOf = (emit: jest.Mock): Record<string, unknown> =>
    (emit.mock.calls as unknown[][])[0][0] as Record<string, unknown>;

  it('issues with just the company CNPJ and an amount', async () => {
    const { emit, handler } = setup();
    const result = await handler(
      { company_tax_id: '11.222.333/0001-81', amount: 150 },
      context,
    );
    expect(result).toEqual({
      invoice_id: 'invoice-1',
      access_key: '',
      status: 'queued',
    });
    const dto = dtoOf(emit);
    expect(dto).toMatchObject({
      companyTaxId: '11.222.333/0001-81',
      amount: 150,
      customer: undefined,
      options: undefined,
    });
    expect(dto.companyId).toBeUndefined();
    expect(dto.competenceDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('keeps an explicit competence date and passes description, discount and external id', async () => {
    const { emit, handler } = setup();
    await handler(
      {
        company_tax_id: '11222333000181',
        amount: 100,
        description: 'Consultoria',
        discount: 10,
        competence_date: '2026-10-01',
        external_id: 'order-42',
      },
      context,
    );
    expect(dtoOf(emit)).toMatchObject({
      competenceDate: '2026-10-01',
      discount: 10,
      externalId: 'order-42',
      service: expect.objectContaining({ description: 'Consultoria' }),
    });
  });

  it('passes the purchase order and the notes to the invoice request', async () => {
    const { emit, handler } = setup();
    await handler(
      {
        company_tax_id: '11222333000181',
        amount: 100,
        purchase_order: 'PO-4521',
        notes: 'Parcela 2 de 3',
      },
      context,
    );
    expect(dtoOf(emit)).toMatchObject({
      purchaseOrder: 'PO-4521',
      notes: 'Parcela 2 de 3',
    });
  });

  it('passes the full customer address (number, district, complement, city code) to the intake', async () => {
    const { emit, handler } = setup();
    await handler(
      {
        company_tax_id: '11222333000181',
        amount: 100,
        customer: {
          name: 'Cliente',
          tax_id: '52998224725',
          address: {
            street: 'Rua A',
            number: '100',
            complement: 'Sala 2',
            district: 'Centro',
            city: 'São Paulo',
            city_code: '3550308',
            state: 'SP',
            zip: '01001000',
          },
        },
      },
      context,
    );
    expect((dtoOf(emit).customer as { address?: unknown }).address).toEqual({
      street: 'Rua A',
      number: '100',
      complement: 'Sala 2',
      district: 'Centro',
      city: 'São Paulo',
      cityCode: '3550308',
      state: 'SP',
      zip: '01001000',
    });
  });

  it('rejects a customer city_code that is not 7 digits', async () => {
    const { handler } = setup();
    await expect(
      handler(
        {
          company_tax_id: '11222333000181',
          amount: 100,
          customer: {
            name: 'Cliente',
            tax_id: '52998224725',
            address: { city_code: '123' },
          },
        },
        context,
      ),
    ).rejects.toThrow(/city_code/);
  });

  it('passes a customer abroad without asking for a CPF or CNPJ', async () => {
    const { emit, handler } = setup();
    await handler(
      {
        company_tax_id: '11222333000181',
        amount: 100,
        customer: {
          name: 'Acme Inc.',
          foreign: {
            tax_id: '12-3456789',
            country: 'US',
            postal_code: '94105',
            city: 'San Francisco',
            region: 'CA',
            street: '1 Market St',
            number: '100',
            district: 'SoMa',
          },
        },
      },
      context,
    );
    expect(dtoOf(emit).customer).toMatchObject({
      name: 'Acme Inc.',
      foreign: {
        taxId: '12-3456789',
        country: 'US',
        postalCode: '94105',
        district: 'SoMa',
      },
    });
  });

  it('maps foreign_trade (snake_case) to service.foreignTrade', async () => {
    const { emit, handler } = setup();
    await handler(
      {
        company_tax_id: '11222333000181',
        amount: 100,
        foreign_trade: {
          service_mode: '1',
          relationship: '0',
          currency: '220',
          amount_in_currency: 1500.5,
          support_mechanism_provider: '01',
          support_mechanism_taker: '01',
          temporary_goods_movement: '2',
          import_declaration_number: '123456789012',
          send_to_mdic: '1',
          result_country: 'US',
        },
      },
      context,
    );
    expect(
      (dtoOf(emit).service as { foreignTrade: unknown }).foreignTrade,
    ).toEqual({
      serviceMode: '1',
      relationship: '0',
      currency: '220',
      amountInCurrency: 1500.5,
      supportMechanismProvider: '01',
      supportMechanismTaker: '01',
      temporaryGoodsMovement: '2',
      importDeclarationNumber: '123456789012',
      exportRegistrationNumber: undefined,
      invoiceNumber: undefined,
      exchangeContractNumber: undefined,
      sendToMdic: '1',
      resultCountry: 'US',
    });
  });

  it('declares foreign_trade in nfse_issue, nfse_issue_batch and nfse_calculate', () => {
    for (const properties of [
      NFSE_ISSUE_TOOL.inputSchema.properties,
      NFSE_ISSUE_BATCH_TOOL.inputSchema.properties.invoices.items.properties,
      NFSE_CALCULATE_TOOL.inputSchema.properties,
    ])
      expect(properties.foreign_trade.required).toEqual([
        'service_mode',
        'relationship',
        'currency',
        'amount_in_currency',
        'support_mechanism_provider',
        'support_mechanism_taker',
        'temporary_goods_movement',
      ]);
  });

  it('passes the declared deduction to the invoice request', async () => {
    const { emit, handler } = setup();
    await handler(
      {
        company_tax_id: '11222333000181',
        amount: 100,
        deduction: 40,
      },
      context,
    );
    expect(dtoOf(emit)).toMatchObject({ amount: 100, deduction: 40 });
  });

  it('rejects a negative deduction', async () => {
    const { handler } = setup();
    await expect(
      handler(
        { company_tax_id: '11222333000181', amount: 100, deduction: -1 },
        context,
      ),
    ).rejects.toThrow();
  });

  it('maps the schedule and email options', async () => {
    const { emit, handler } = setup();
    await handler(
      {
        company_tax_id: '11222333000181',
        amount: 100,
        competence_date: '2026-12-01',
        emission_type: 'SCHEDULE',
        send_email: true,
      },
      context,
    );
    expect(dtoOf(emit).options).toEqual({
      type: 'SCHEDULE',
      email: { send: true },
    });
  });

  it('treats an empty customer as an anonymous consumer', async () => {
    const { emit, handler } = setup();
    await handler(
      { company_tax_id: '11222333000181', amount: 10, customer: {} },
      context,
    );
    expect(dtoOf(emit).customer).toBeUndefined();
  });

  it('accepts a customer with only a tax id', async () => {
    const { emit, handler } = setup();
    await handler(
      {
        company_tax_id: '11222333000181',
        amount: 10,
        customer: { tax_id: '00202989000116' },
      },
      context,
    );
    expect(dtoOf(emit).customer).toMatchObject({ taxId: '00202989000116' });
  });

  it('requires the tax id as soon as any customer data is sent', async () => {
    const { emit, handler } = setup();
    await expect(
      handler(
        {
          company_tax_id: '11222333000181',
          amount: 10,
          customer: { name: 'Só o nome', email: 'a@b.com' },
        },
        context,
      ),
    ).rejects.toThrow(/customer\.tax_id/);
    expect(emit).not.toHaveBeenCalled();
  });

  it('still sums itemized services and rounds to cents', async () => {
    const { emit, handler } = setup();
    await handler(
      {
        company_tax_id: '11222333000181',
        services: [
          { description: 'A', quantity: 3, unit_price: 0.1 },
          { description: 'B', quantity: 1, unit_price: 10 },
        ],
      },
      context,
    );
    expect(dtoOf(emit)).toMatchObject({
      amount: 10.3,
      service: expect.objectContaining({ description: 'A; B' }),
    });
  });

  it('requires a company reference', async () => {
    const { handler } = setup();
    await expect(handler({ amount: 10 }, context)).rejects.toThrow(
      /company_id/,
    );
  });

  it('requires an amount or services', async () => {
    const { handler } = setup();
    await expect(
      handler({ company_tax_id: '11222333000181' }, context),
    ).rejects.toThrow(/amount/);
  });

  it('rejects sending both amount and services', async () => {
    const { handler } = setup();
    await expect(
      handler(
        {
          company_tax_id: '11222333000181',
          amount: 10,
          services: [{ description: 'A', quantity: 1, unit_price: 10 }],
        },
        context,
      ),
    ).rejects.toThrow(/either amount or services/);
  });

  it('explains which nested field is wrong', async () => {
    const { handler } = setup();
    await expect(
      handler(
        {
          company_tax_id: '11222333000181',
          amount: 10,
          customer: { email: 'not-an-email' },
        },
        context,
      ),
    ).rejects.toThrow(/customer\.email/);
  });
});

describe('nfse_issue scheduling', () => {
  const context = {
    tenantId: 'tenant-1',
    executionEnvironment: 'test',
  } as AuthContext;
  const scheduleOf = (over: Record<string, unknown> = {}) => ({
    props: {
      id: 'sch-1',
      kind: 'recurring',
      frequency: 'WEEKLY',
      status: 'active',
      nextRunOn: '2026-11-09',
      endsOn: null,
      ...over,
    },
  });
  const setup = () => {
    const emit = jest
      .fn()
      .mockResolvedValue({ kind: 'schedule', schedule: scheduleOf() });
    return {
      emit,
      handler: createNfseIssueHandler(
        { emit, preview: jest.fn() },
        { findById: jest.fn() },
      ),
    };
  };
  const base = {
    company_tax_id: '11.222.333/0001-81',
    amount: 100,
    competence_date: '2026-11-09',
  };

  it('RECURRING maps to options.recurrence and answers with the schedule, not an invoice', async () => {
    const { emit, handler } = setup();
    const out = await handler(
      {
        ...base,
        emission_type: 'RECURRING',
        recurrence_frequency: 'MONTHLY',
        recurrence_ends_on: '2027-06-30',
      },
      context,
    );
    const dto = (emit.mock.calls as unknown[][])[0][0] as {
      competenceDate: string;
      options: Record<string, unknown>;
    };
    expect(dto.competenceDate).toBe('2026-11-09');
    expect(dto.options).toMatchObject({
      type: 'RECURRING',
      recurrence: { frequency: 'MONTHLY', endsOn: '2027-06-30' },
    });
    expect(out).toEqual({
      schedule_id: 'sch-1',
      kind: 'recurring',
      frequency: 'WEEKLY',
      status: 'active',
      next_run_on: '2026-11-09',
      ends_on: null,
    });
  });

  it('SCHEDULE needs no frequency', async () => {
    const { emit, handler } = setup();
    await handler({ ...base, emission_type: 'SCHEDULE' }, context);
    expect(emit).toHaveBeenCalled();
  });

  it.each([
    [
      'RECURRING without a frequency',
      { emission_type: 'RECURRING' },
      /recurrence_frequency/,
    ],
    [
      'a frequency without RECURRING',
      { emission_type: 'SCHEDULE', recurrence_frequency: 'WEEKLY' },
      /only allowed/,
    ],
    [
      'a deadline without RECURRING',
      { recurrence_ends_on: '2027-01-01' },
      /only allowed/,
    ],
    [
      'SCHEDULE without a date',
      { emission_type: 'SCHEDULE', competence_date: undefined },
      /competence_date/,
    ],
  ])('refuses %s', async (_label, extra, message) => {
    const { emit, handler } = setup();
    await expect(handler({ ...base, ...extra }, context)).rejects.toThrow(
      message,
    );
    expect(emit).not.toHaveBeenCalled();
  });
});
