import type { ConfigService } from '@nestjs/config';
import type { DataSource } from 'typeorm';
import { buildChecks } from './monitor.checks';
import { MonitorService } from './monitor.service';
import type {
  MonitorCode,
  MonitorFinding,
  MonitorTarget,
} from './monitor.types';

jest.mock('./monitor.checks', () => ({ buildChecks: jest.fn() }));

const t0 = new Date('2026-12-12T15:15:00.000Z');
const hours = (n: number) => new Date(t0.getTime() + n * 3_600_000);
const since = new Date('2026-12-12T12:00:00.000Z');

class MemoryFindings {
  rows: MonitorFinding[] = [];
  private seq = 0;
  listOpen(code: MonitorCode) {
    return Promise.resolve(
      this.rows.filter((r) => r.code === code && !r.resolvedAt),
    );
  }
  open(
    code: MonitorCode,
    targetKey: string,
    details: Record<string, unknown>,
    now: Date,
  ) {
    const row: MonitorFinding = {
      id: `f${++this.seq}`,
      code,
      targetKey,
      details,
      firstSeenAt: now,
      lastSeenAt: now,
      lastNotifiedAt: null,
      resolvedAt: null,
    };
    this.rows.push(row);
    return Promise.resolve(row);
  }
  touch(id: string, details: Record<string, unknown>, now: Date) {
    const row = this.rows.find((r) => r.id === id)!;
    row.details = details;
    row.lastSeenAt = now;
    return Promise.resolve();
  }
  markNotified(id: string, now: Date) {
    this.rows.find((r) => r.id === id)!.lastNotifiedAt = now;
    return Promise.resolve();
  }
  resolve(id: string, now: Date) {
    this.rows.find((r) => r.id === id)!.resolvedAt = now;
    return Promise.resolve();
  }
}

function target(over: Partial<MonitorTarget> = {}): MonitorTarget {
  return { key: 'tenant-1', ids: ['i1', 'i2'], count: 2, since, ...over };
}

function setup(
  env: Record<string, unknown>,
  checks: Array<{
    code: MonitorCode;
    needsBilling?: boolean;
    needsPix?: boolean;
    run: jest.Mock;
  }>,
) {
  (buildChecks as jest.Mock).mockReturnValue(checks);
  const findings = new MemoryFindings();
  const sent: Array<{ to: string; subject: string; text: string }> = [];
  const email = {
    enqueueNotice: jest.fn((to: string, rendered: never) => {
      const r = rendered as { subject: string; text: string };
      sent.push({ to, subject: r.subject, text: r.text });
      return Promise.resolve();
    }),
  };
  const session = {
    run: jest.fn((work: (q: unknown) => Promise<unknown>) => work(jest.fn())),
  };
  const config = {
    get: (key: string) => env[key],
  } as unknown as ConfigService;
  const service = new MonitorService(
    config,
    session as never,
    findings as never,
    email as never,
    { options: { schema: 'corvo' } } as unknown as DataSource,
  );
  return { service, findings, email, sent, session };
}

const on = {
  MONITOR_ENABLED: true,
  MONITOR_ALERT_EMAILS: 'dono@corvo.test',
  DEPLOYMENT_MODE: 'cloud',
  PAYMENT_ALLOWED_PROVIDERS: 'stripe,woovi',
  APP_URL: 'https://app.test/app',
};

describe('MonitorService', () => {
  it('MONITOR_ENABLED=false não faz nada', async () => {
    const run = jest.fn().mockResolvedValue([target()]);
    const f = setup({ ...on, MONITOR_ENABLED: false }, [
      { code: 'nota_travada', run },
    ]);
    expect(await f.service.run(t0)).toBeNull();
    expect(run).not.toHaveBeenCalled();
    expect(f.session.run).not.toHaveBeenCalled();
    expect(f.email.enqueueNotice).not.toHaveBeenCalled();
    expect(f.findings.rows).toHaveLength(0);
  });

  it('achado novo: grava e manda o e-mail de alerta, com assunto e bloco ---dados---', async () => {
    const run = jest.fn().mockResolvedValue([target()]);
    const f = setup(on, [{ code: 'nota_travada', run }]);
    const result = await f.service.run(t0);
    expect(result).toMatchObject({ opened: 1, repeated: 0, resolved: 0 });
    expect(f.findings.rows).toHaveLength(1);
    expect(f.findings.rows[0].lastNotifiedAt).toEqual(t0);
    expect(f.sent).toHaveLength(1);
    expect(f.sent[0].to).toBe('dono@corvo.test');
    expect(f.sent[0].subject).toBe(
      '[Corvo][alerta] nota_travada: 2 notas paradas em revisão ou nova tentativa há mais de 60 min',
    );
    expect(f.sent[0].text).toContain('https://app.test/app/admin/saude');
    const block = f.sent[0].text.split('---dados---\n')[1];
    expect(JSON.parse(block)).toEqual({
      codigo: 'nota_travada',
      alvo: 'tenant-1',
      ids: ['i1', 'i2'],
      contagem: 2,
      desde: since.toISOString(),
    });
  });

  it('um e-mail por achado, sem agrupar', async () => {
    const run = jest
      .fn()
      .mockResolvedValue([target(), target({ key: 'tenant-2' })]);
    const f = setup(on, [{ code: 'nota_travada', run }]);
    await f.service.run(t0);
    expect(f.sent).toHaveLength(2);
    expect(f.sent[0].text).toContain('Alvo: tenant-1');
    expect(f.sent[1].text).toContain('Alvo: tenant-2');
  });

  it('continua aberto: atualiza last_seen e só repete depois do intervalo', async () => {
    const run = jest.fn().mockResolvedValue([target()]);
    const f = setup(on, [{ code: 'nota_travada', run }]);
    await f.service.run(t0);
    await f.service.run(hours(1));
    await f.service.run(hours(5));
    expect(f.sent).toHaveLength(1);
    expect(f.findings.rows[0].lastSeenAt).toEqual(hours(5));
    const again = await f.service.run(hours(6));
    expect(again).toMatchObject({ opened: 0, repeated: 1 });
    expect(f.sent).toHaveLength(2);
    expect(f.sent[1].subject).toContain('[Corvo][alerta] nota_travada');
    expect(f.findings.rows[0].lastNotifiedAt).toEqual(hours(6));
    await f.service.run(hours(11));
    expect(f.sent).toHaveLength(2);
    expect(f.findings.rows).toHaveLength(1);
  });

  it('respeita MONITOR_REPEAT_HOURS', async () => {
    const run = jest.fn().mockResolvedValue([target()]);
    const f = setup({ ...on, MONITOR_REPEAT_HOURS: 2 }, [
      { code: 'nota_travada', run },
    ]);
    await f.service.run(t0);
    await f.service.run(hours(2));
    expect(f.sent).toHaveLength(2);
  });

  it('sumiu: marca resolvido e manda o e-mail de resolvido uma vez', async () => {
    const run = jest.fn().mockResolvedValueOnce([target()]);
    const f = setup(on, [{ code: 'nota_travada', run }]);
    await f.service.run(t0);
    run.mockResolvedValue([]);
    const result = await f.service.run(hours(2));
    expect(result).toMatchObject({ resolved: 1 });
    expect(f.findings.rows[0].resolvedAt).toEqual(hours(2));
    expect(f.sent).toHaveLength(2);
    expect(f.sent[1].subject).toMatch(/^\[Corvo\]\[resolvido\] nota_travada: /);
    const data = JSON.parse(f.sent[1].text.split('---dados---\n')[1]);
    expect(data).toMatchObject({
      codigo: 'nota_travada',
      alvo: 'tenant-1',
      resolvido_em: hours(2).toISOString(),
    });
    await f.service.run(hours(3));
    expect(f.sent).toHaveLength(2);
  });

  it('se voltar depois de resolvido, abre um achado novo e avisa de novo', async () => {
    const run = jest.fn().mockResolvedValueOnce([target()]);
    const f = setup(on, [{ code: 'nota_travada', run }]);
    await f.service.run(t0);
    run.mockResolvedValueOnce([]);
    await f.service.run(hours(1));
    run.mockResolvedValue([target()]);
    await f.service.run(hours(2));
    expect(f.findings.rows).toHaveLength(2);
    expect(f.sent.map((m) => m.subject.split(' ')[0])).toEqual([
      '[Corvo][alerta]',
      '[Corvo][resolvido]',
      '[Corvo][alerta]',
    ]);
  });

  it('MONITOR_ALERT_EMAILS vazio: grava, não manda e-mail e avisa assim que houver destinatário', async () => {
    const run = jest.fn().mockResolvedValue([target()]);
    const env = { ...on, MONITOR_ALERT_EMAILS: '' };
    const f = setup(env, [{ code: 'nota_travada', run }]);
    await f.service.run(t0);
    expect(f.findings.rows).toHaveLength(1);
    expect(f.findings.rows[0].lastNotifiedAt).toBeNull();
    expect(f.email.enqueueNotice).not.toHaveBeenCalled();
    env.MONITOR_ALERT_EMAILS = 'dono@corvo.test';
    await f.service.run(hours(1));
    expect(f.sent).toHaveLength(1);
    expect(f.findings.rows[0].lastNotifiedAt).toEqual(hours(1));
  });

  it('sem e-mail enviado antes, resolver não manda e-mail de resolvido', async () => {
    const run = jest.fn().mockResolvedValueOnce([target()]);
    const f = setup({ ...on, MONITOR_ALERT_EMAILS: '' }, [
      { code: 'nota_travada', run },
    ]);
    await f.service.run(t0);
    run.mockResolvedValue([]);
    await f.service.run(hours(1));
    expect(f.findings.rows[0].resolvedAt).toEqual(hours(1));
    expect(f.email.enqueueNotice).not.toHaveBeenCalled();
  });

  it('e-mail que falhou ao entrar na fila não conta como avisado (tenta na hora seguinte)', async () => {
    const run = jest.fn().mockResolvedValue([target()]);
    const f = setup(on, [{ code: 'nota_travada', run }]);
    f.email.enqueueNotice.mockRejectedValueOnce(new Error('redis down'));
    await f.service.run(t0);
    expect(f.findings.rows[0].lastNotifiedAt).toBeNull();
    await f.service.run(hours(1));
    expect(f.sent).toHaveLength(1);
  });

  it('manda para todos os destinatários', async () => {
    const run = jest.fn().mockResolvedValue([target()]);
    const f = setup({ ...on, MONITOR_ALERT_EMAILS: 'a@x.test, b@x.test' }, [
      { code: 'nota_travada', run },
    ]);
    await f.service.run(t0);
    expect(f.sent.map((m) => m.to)).toEqual(['a@x.test', 'b@x.test']);
  });

  it('a falha de uma checagem não para as outras nem resolve os achados dela', async () => {
    const broken = jest.fn().mockResolvedValueOnce([target()]);
    const fine = jest.fn().mockResolvedValue([target({ key: 'global' })]);
    const f = setup(on, [
      { code: 'nota_travada', run: broken },
      { code: 'fila_emissao_parada', run: fine },
    ]);
    await f.service.run(t0);
    broken.mockRejectedValue(new Error('sql down'));
    const result = await f.service.run(hours(1));
    expect(result?.failedChecks).toEqual(['nota_travada']);
    expect(
      f.findings.rows.find((r) => r.code === 'nota_travada')?.resolvedAt,
    ).toBeNull();
    expect(
      f.findings.rows.find((r) => r.code === 'fila_emissao_parada')?.lastSeenAt,
    ).toEqual(hours(1));
  });

  describe('billing desligado pula as checagens de cobrança', () => {
    const checks = () => {
      const bill = jest.fn().mockResolvedValue([target()]);
      const pix = jest.fn().mockResolvedValue([target()]);
      const plain = jest.fn().mockResolvedValue([]);
      return {
        bill,
        pix,
        plain,
        list: [
          { code: 'checkout_com_erro' as const, needsBilling: true, run: bill },
          {
            code: 'pix_pago_nao_liberado' as const,
            needsBilling: true,
            needsPix: true,
            run: pix,
          },
          { code: 'nota_travada' as const, run: plain },
        ],
      };
    };

    it('self_hosted: só roda as que não são de cobrança', async () => {
      const c = checks();
      const f = setup(
        {
          ...on,
          DEPLOYMENT_MODE: 'self_hosted',
          PAYMENT_ALLOWED_PROVIDERS: '',
        },
        c.list,
      );
      await f.service.run(t0);
      expect(c.bill).not.toHaveBeenCalled();
      expect(c.pix).not.toHaveBeenCalled();
      expect(c.plain).toHaveBeenCalled();
      expect(f.findings.rows).toHaveLength(0);
    });

    it('nuvem sem Woovi: roda cobrança, pula o Pix', async () => {
      const c = checks();
      const f = setup({ ...on, PAYMENT_ALLOWED_PROVIDERS: 'stripe' }, c.list);
      await f.service.run(t0);
      expect(c.bill).toHaveBeenCalled();
      expect(c.pix).not.toHaveBeenCalled();
    });

    it('nuvem com Woovi: roda tudo', async () => {
      const c = checks();
      const f = setup(on, c.list);
      await f.service.run(t0);
      expect(c.bill).toHaveBeenCalled();
      expect(c.pix).toHaveBeenCalled();
      expect(c.plain).toHaveBeenCalled();
    });
  });

  it('formato do assunto de cada código: [Corvo][alerta] <codigo>: <resumo>', async () => {
    const codes: MonitorCode[] = [
      'pix_pago_nao_liberado',
      'checkout_com_erro',
      'assinatura_inconsistente',
      'webhook_entrada_falhando',
      'integracao_precisa_atencao',
      'nota_travada',
      'rejeicao_subindo',
      'fila_emissao_parada',
      'certificado_vencendo',
    ];
    const f = setup(
      on,
      codes.map((code) => ({
        code,
        run: jest
          .fn()
          .mockResolvedValue([
            target({ extra: { total: 10, percent: 40 }, count: 4 }),
          ]),
      })),
    );
    await f.service.run(t0);
    expect(f.sent).toHaveLength(9);
    for (const [i, code] of codes.entries()) {
      expect(f.sent[i].subject).toMatch(
        new RegExp(`^\\[Corvo\\]\\[alerta\\] ${code}: .+`),
      );
      expect(f.sent[i].text).toContain('---dados---\n{"codigo":"' + code);
      // No customer data: only internal ids.
      expect(f.sent[i].text).not.toMatch(/@(?!corvo)/);
    }
  });
});
