import { PAYMENT_GRACE_MS } from '@/modules/billing/domain/billing-policy';
import { buildChecks } from './monitor.checks';
import type { MonitorCode, MonitorConfig } from './monitor.types';

const cfg: MonitorConfig = {
  enabled: true,
  alertEmails: [],
  repeatHours: 6,
  pixPendingMinutes: 45,
  stuckInvoiceMinutes: 50,
  queueStaleMinutes: 25,
  rejectionRatePercent: 40,
  rejectionMinInvoices: 7,
  certExpiryDays: 12,
  fairUseNotes: 10000,
  billingEnabled: true,
  cloud: true,
  pixEnabled: true,
  appUrl: 'https://app.test/app',
};
const now = new Date('2026-12-12T15:15:00.000Z');
const since = '2026-12-12T10:00:00.000Z';

const t = (table: string) => `"corvo"."${table}"`;

function check(code: MonitorCode) {
  const found = buildChecks(cfg, t).find((c) => c.code === code);
  if (!found) throw new Error(`no check ${code}`);
  return found;
}

function fakeQuery(...answers: unknown[][]) {
  const calls: { sql: string; params: readonly unknown[] }[] = [];
  const q = jest.fn((sql: string, params: readonly unknown[] = []) => {
    calls.push({ sql, params });
    return Promise.resolve(answers[calls.length - 1] ?? []);
  });
  return { q: q as never, calls };
}

describe('monitor checks', () => {
  it('has the eleven checks, billing ones marked', () => {
    const all = buildChecks(cfg, t);
    expect(all.map((c) => c.code)).toEqual([
      'pix_pago_nao_liberado',
      'checkout_com_erro',
      'assinatura_inconsistente',
      'webhook_entrada_falhando',
      'integracao_precisa_atencao',
      'nota_travada',
      'rejeicao_subindo',
      'fila_emissao_parada',
      'certificado_vencendo',
      'uso_justo_ultrapassado',
      'lista_municipios_desatualizada',
    ]);
    expect(all.filter((c) => c.needsBilling).map((c) => c.code)).toEqual([
      'pix_pago_nao_liberado',
      'checkout_com_erro',
      'assinatura_inconsistente',
      'uso_justo_ultrapassado',
    ]);
    expect(all.find((c) => c.needsPix)?.code).toBe('pix_pago_nao_liberado');
  });

  const simple: Array<{
    code: MonitorCode;
    table: string;
    param: number;
    key: string;
  }> = [
    {
      code: 'pix_pago_nao_liberado',
      table: 'payment_intents',
      param: 45,
      key: 'tenant-1',
    },
    {
      code: 'checkout_com_erro',
      table: 'checkout_failures',
      param: 2,
      key: 'tenant-1',
    },
    {
      code: 'assinatura_inconsistente',
      table: 'tenant_billing',
      param: PAYMENT_GRACE_MS / 1000,
      key: 'tenant-1',
    },
    {
      code: 'webhook_entrada_falhando',
      table: 'webhook_events',
      param: 7,
      key: 'woovi',
    },
    {
      code: 'integracao_precisa_atencao',
      table: 'integration_events',
      param: 7,
      key: 'tenant-1',
    },
    {
      code: 'nota_travada',
      table: 'nfse_invoices',
      param: 50,
      key: 'tenant-1',
    },
    {
      code: 'fila_emissao_parada',
      table: 'nfse_invoices',
      param: 25,
      key: 'global',
    },
    {
      code: 'certificado_vencendo',
      table: 'nfse_certificates',
      param: 12,
      key: 'tenant-1',
    },
  ];

  it.each(simple)(
    '$code: devolve o alvo quando há ocorrência, com a tabela e o limite certos',
    async ({ code, table, param, key }) => {
      const { q, calls } = fakeQuery([
        { key, ids: ['a', 'b'], count: '2', since },
      ]);
      const targets = await check(code).run(q, now);
      expect(targets).toEqual([
        { key, ids: ['a', 'b'], count: 2, since: new Date(since) },
      ]);
      expect(calls[0].sql).toContain(`"corvo"."${table}"`);
      expect(calls[0].params).toContain(param);
      expect(calls[0].params[0]).toBe(now);
    },
  );

  it.each(simple)(
    '$code: sem ocorrência não devolve alvo',
    async ({ code }) => {
      const { q } = fakeQuery([]);
      expect(await check(code).run(q, now)).toEqual([]);
    },
  );

  it('só olha dados de produção (nota, integração e certificado de teste não contam)', async () => {
    for (const code of [
      'nota_travada',
      'fila_emissao_parada',
      'integracao_precisa_atencao',
      'certificado_vencendo',
      'rejeicao_subindo',
    ] as const) {
      const { q, calls } = fakeQuery([], []);
      await check(code).run(q, now);
      expect(calls[0].sql).toContain("environment = 'live'");
    }
  });

  it('integração: ignora os pings de cadastro e de teste', async () => {
    const { q, calls } = fakeQuery([]);
    await check('integracao_precisa_atencao').run(q, now);
    expect(calls[0].sql).toContain("state = 'needs_attention'");
    expect(calls[0].sql).toMatch(/NOT IN \('ping', 'test'/);
  });

  it('nota travada: só os três estados de espera', async () => {
    const { q, calls } = fakeQuery([]);
    await check('nota_travada').run(q, now);
    expect(calls[0].sql).toContain(
      "('manual_review', 'reconciliation_required', 'retry_pending')",
    );
  });

  it('rejeição: usa a taxa e o mínimo configurados e junta o alvo geral e os por workspace', async () => {
    const { q, calls } = fakeQuery(
      [{ key: 'tenant-1', ids: ['n1'], count: 4, total: 8, since }],
      [{ key: 'global', ids: ['n1', 'n2'], count: 5, total: 20, since }],
    );
    const targets = await check('rejeicao_subindo').run(q, now);
    expect(calls).toHaveLength(2);
    expect(calls[0].params).toEqual([now, 1, 7, 40]);
    expect(targets.map((x) => x.key)).toEqual(['global', 'tenant-1']);
    expect(targets[0]).toMatchObject({
      count: 5,
      extra: { total: 20, percent: 25 },
    });
    expect(targets[1].extra).toEqual({ total: 8, percent: 50 });
  });

  it('rejeição: abaixo do limite não devolve nada', async () => {
    const { q } = fakeQuery([], []);
    expect(await check('rejeicao_subindo').run(q, now)).toEqual([]);
  });
});
