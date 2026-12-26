import type { ConfigService } from '@nestjs/config';
import { Invoice } from '../domain/invoice';
import { fiscalSnapshotFor } from '../domain/fiscal/__fixtures__/fiscal-snapshot';
import { portalNfseXml } from '../domain/fiscal/__fixtures__/portal-nfse-xml';
import { DpsBuilder } from '../domain/fiscal/dps/dps-builder';
import type { IFiscalSnapshotRepository } from '../domain/fiscal/fiscal-snapshot.repository';
import { DpsNumberingService } from './dps-numbering.service';
import { InvoiceWebhookPublisher } from './invoice-webhook.publisher';
import { NfseWorkflowService } from './nfse-workflow.service';

jest.mock('./fiscal/fiscal.metrics');

/**
 * Two workspaces may register the same CNPJ, and each numbers its DPS on its own, so both can use
 * the same series and number. The government here is simulated and shared by the two: it knows a
 * note only by its DPS id (municipality, CNPJ, series, number).
 */
const TAX_ID = '11222333000181';
const WORKSPACE_A = '11111111-1111-4111-8111-111111111111';
const WORKSPACE_B = '22222222-2222-4222-8222-222222222222';

type Sale = { amount: number };
type Note = { accessKey: string; nfseNumber: number; xmlAuthorized: string };
type Payload = {
  number: number;
  serie: string;
  tenantId: string;
  valores: { vServ: number };
};

/**
 * `refuses`: a repeated DPS is refused (E0014). `returns-existing`: the answer for a repeated DPS
 * is the note already registered, as a query after a lost response gives.
 */
function government(onRepeated: 'refuses' | 'returns-existing') {
  const notes = new Map<string, Note & { tenantId: string }>();
  let sequence = 0;
  const key = (series: string, number: number) => `${series}:${number}`;
  const provider = {
    notes,
    resolve: (): unknown => provider,
    isSimulated: () => false,
    issue: jest.fn((payload: Payload) => {
      const id = key(payload.serie, payload.number);
      const existing = notes.get(id);
      if (existing)
        return Promise.resolve(
          onRepeated === 'refuses'
            ? {
                success: false,
                requiresReconciliation: false,
                errorCode: 'DPS_NUMBER_ALREADY_USED',
                errorMessage: 'E0014',
              }
            : { success: true, requiresReconciliation: false, ...existing },
        );
      sequence += 1;
      const note = {
        tenantId: payload.tenantId,
        accessKey: String(sequence).padStart(50, '4'),
        nfseNumber: sequence,
        xmlAuthorized: portalNfseXml({
          providerCnpj: TAX_ID,
          amount: payload.valores.vServ.toFixed(2),
          competenceDate: '2026-11-01',
          series: payload.serie,
          number: payload.number,
        }),
      };
      notes.set(id, note);
      return Promise.resolve({
        success: true,
        requiresReconciliation: false,
        ...note,
      });
    }),
    queryByDps: jest.fn((idDps: string) => {
      const number = Number(idDps.slice(-15));
      const note = notes.get(key('1', number));
      return Promise.resolve(
        note ? { status: 'authorized', ...note } : { status: 'not_found' },
      );
    }),
  };
  return provider;
}

/** One workspace: its own company row, numbering and invoices; the government is shared. */
function workspace(
  tenantId: string,
  gov: ReturnType<typeof government>,
  invoices: Map<string, Invoice>,
) {
  const company = {
    id: `company-${tenantId}`,
    taxId: TAX_ID,
    legalName: 'Empresa Teste',
    municipalReg: '123',
    municipalRegForDps: '123',
    municipalityCode: '3550308',
  };
  let last = 0;
  let checkedAt: Date | null = null;
  const sequences = {
    reserveNext: jest.fn(() =>
      Promise.resolve({ series: '1', number: ++last }),
    ),
    current: () => Promise.resolve({ series: '1', lastNumber: last }),
    raiseTo: (_c: string, _t: string, _e: string, value: number) => {
      last = Math.max(last, value);
      return Promise.resolve();
    },
    numberingCheckedAt: () => Promise.resolve(checkedAt),
    markNumberingChecked: () => {
      checkedAt = new Date();
      return Promise.resolve();
    },
  };
  const companies = { findById: () => Promise.resolve(company) };
  const certificates = {
    forCompany: () =>
      Promise.resolve({ pfxBuffer: Buffer.alloc(0), password: '' }),
  };
  const repository = {
    findByIdAndTenantId: (id: string, owner: string) =>
      Promise.resolve(
        owner === tenantId ? (invoices.get(id) ?? null) : undefined,
      ),
    save: jest.fn(),
    saveDpsInfo: jest.fn(),
    saveSigningTrace: jest.fn(),
    hasIssuedNote: () =>
      Promise.resolve(
        [...invoices.values()].some(
          (i) => i.tenantId === tenantId && i.status === 'authorized',
        ),
      ),
    // What the real repository answers across every workspace.
    isAccessKeyHeldByAnother: (accessKey: string, invoiceId: string) =>
      Promise.resolve(
        [...invoices.values()].some(
          (i) => i.id !== invoiceId && i.accessKey === accessKey,
        ),
      ),
  };
  const documents = { saveXml: jest.fn() };
  const numbering = new DpsNumberingService(
    sequences as never,
    repository as never,
    companies as never,
    certificates as never,
    gov as never,
  );
  const service = new NfseWorkflowService(
    repository as never,
    sequences as never,
    companies as never,
    certificates as never,
    gov as never,
    { transition: jest.fn().mockResolvedValue(true) } as never,
    { add: jest.fn() } as never,
    new InvoiceWebhookPublisher(
      {
        findByTenantIdAndEvent: jest.fn().mockResolvedValue([]),
      } as never,
      { enqueue: jest.fn(), publishToPayer: jest.fn() } as never,
    ),
    documents as never,
    {
      findEffective: jest.fn().mockResolvedValue({
        taxRegime: 'LUCRO_PRESUMIDO',
        specialTaxRegime: null,
      }),
    } as never,
    {
      findByInvoiceId: (id: string, t: string) =>
        Promise.resolve(fiscalSnapshotFor(id, t, company.id)),
    } as unknown as IFiscalSnapshotRepository,
    new DpsBuilder(),
    {
      getOrThrow: jest.fn().mockReturnValue({ dpsLayout: 'rtc-v1.01' }),
      get: jest.fn(),
    } as unknown as ConfigService,
    undefined,
    numbering,
  );
  return {
    documents,
    sequences,
    async issue(sale: Sale) {
      const invoice = Invoice.create(
        {
          companyId: company.id,
          customer: null,
          service: {
            description: 'Serviço',
            code: '010601',
            municipalityCode: '3550308',
          },
          amount: sale.amount,
          competenceDate: new Date('2026-11-01'),
          environment: 'live',
        },
        tenantId,
      );
      invoices.set(invoice.id, invoice);
      await service.process({
        invoiceId: invoice.id,
        tenantId,
        companyId: company.id,
      });
      return invoice;
    },
  };
}

function twoWorkspaces(onRepeated: 'refuses' | 'returns-existing') {
  const gov = government(onRepeated);
  const invoices = new Map<string, Invoice>();
  return {
    gov,
    a: workspace(WORKSPACE_A, gov, invoices),
    b: workspace(WORKSPACE_B, gov, invoices),
  };
}

describe('two workspaces with the same CNPJ', () => {
  it('the first note of B skips the numbers A already used', async () => {
    const { a, b } = twoWorkspaces('refuses');
    const first = await a.issue({ amount: 100 });
    const second = await b.issue({ amount: 100 });

    expect([first.dpsNumber, second.dpsNumber]).toEqual([1, 2]);
    expect([first.status, second.status]).toEqual(['authorized', 'authorized']);
    expect(second.accessKey).not.toBe(first.accessKey);
  });

  it.each([
    ['refuses', 250],
    ['refuses', 100],
    ['returns-existing', 250],
    // Same customer, amount and day in both workspaces.
    ['returns-existing', 100],
  ] as const)(
    'when A takes the number B would use next (government %s, amount %d), B takes the next free one',
    async (onRepeated, amount) => {
      const { gov, a, b } = twoWorkspaces(onRepeated);
      await b.issue({ amount: 10 }); // number 1, B's first note
      const ofA = await a.issue({ amount: 100 }); // A starts after it: number 2
      // B's sequence says 2, which is A's by now.
      const ofB = await b.issue({ amount });

      expect(ofB.status).toBe('authorized');
      expect(ofA.dpsNumber).toBe(2);
      expect(ofB.dpsNumber).toBe(3);
      expect(ofB.accessKey).not.toBe(ofA.accessKey);
      expect(gov.notes.get('1:3')?.tenantId).toBe(WORKSPACE_B);
      // Nothing of A's notes was ever stored for B.
      const stored = b.documents.saveXml.mock.calls.map(
        ([, , xml]) => xml as string,
      );
      const ofWorkspaceA = [...gov.notes.values()]
        .filter((note) => note.tenantId === WORKSPACE_A)
        .map((note) => note.xmlAuthorized);
      for (const xml of stored) expect(ofWorkspaceA).not.toContain(xml);
    },
  );
});
