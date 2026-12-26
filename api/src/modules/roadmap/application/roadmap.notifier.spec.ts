import type { ConfigService } from '@nestjs/config';
import type { EmailService } from '@/modules/email/application/email.service';
import { RoadmapNotifier } from './roadmap.notifier';

const item = {
  id: 'i1',
  title: 'Exportar para Excel',
  description: 'Quero planilhas.',
};

function setup(
  env: Record<string, string>,
  enqueue = jest.fn().mockResolvedValue(undefined),
) {
  const email = { enqueueNotice: enqueue } as unknown as EmailService;
  const config = { get: (k: string) => env[k] } as unknown as ConfigService;
  return { notifier: new RoadmapNotifier(email, config), enqueue };
}

describe('RoadmapNotifier', () => {
  it('manda um e-mail por dono, com o link do admin e sem dados do autor', async () => {
    const { notifier, enqueue } = setup({
      PLATFORM_ADMIN_EMAILS: 'dono@example.com, Outro@Example.com',
      APP_URL: 'https://app.example.com/app/',
    });
    await notifier.suggestionCreated(item);
    expect(enqueue).toHaveBeenCalledTimes(2);
    expect(
      (enqueue.mock.calls as [string, unknown][]).map(([to]) => to),
    ).toEqual(['dono@example.com', 'outro@example.com']);
    const [[, email]] = enqueue.mock.calls as [
      [string, { text: string; subject: string }],
    ];
    expect(email.subject).toContain('Exportar para Excel');
    expect(email.text).toContain('https://app.example.com/app/admin/roadmap');
  });

  it('lista vazia: só registra no log, sem lançar erro', async () => {
    const { notifier, enqueue } = setup({ PLATFORM_ADMIN_EMAILS: '' });
    await expect(notifier.suggestionCreated(item)).resolves.toBeUndefined();
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('falha no envio não lança e não impede os outros destinatários', async () => {
    const enqueue = jest
      .fn()
      .mockRejectedValueOnce(new Error('fila fora'))
      .mockResolvedValue(undefined);
    const { notifier } = setup(
      { PLATFORM_ADMIN_EMAILS: 'a@example.com,b@example.com' },
      enqueue,
    );
    await expect(notifier.suggestionCreated(item)).resolves.toBeUndefined();
    expect(enqueue).toHaveBeenCalledTimes(2);
  });
});
