import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { emailLayout, paragraph } from '@/infra/external/email/email-templates';
import { parsePlatformAdminEmails } from '@/modules/auth/application/platform-admin.policy';
import { EmailService } from '@/modules/email/application/email.service';

const DEFAULT_APP_URL = 'https://www.corvo.tech/app';

/**
 * Internal notice to the owner when a customer suggests something. It is not a customer e-mail: it goes
 * to PLATFORM_ADMIN_EMAILS (empty list: only the log) and never breaks the request that triggered it.
 * The e-mail carries the suggestion text only, never who wrote it (the admin screen shows that).
 */
@Injectable()
export class RoadmapNotifier {
  private readonly logger = new Logger(RoadmapNotifier.name);

  constructor(
    private readonly email: EmailService,
    private readonly config: ConfigService,
  ) {}

  async suggestionCreated(item: {
    id: string;
    title: string;
    description: string;
  }): Promise<void> {
    const recipients = [
      ...parsePlatformAdminEmails(
        this.config.get<string>('PLATFORM_ADMIN_EMAILS'),
      ),
    ];
    if (recipients.length === 0) {
      this.logger.log({
        event: 'roadmap_suggestion_created',
        itemId: item.id,
        notified: 0,
      });
      return;
    }
    // APP_URL already ends in /app.
    const base = (
      this.config.get<string>('APP_URL') ?? DEFAULT_APP_URL
    ).replace(/\/+$/, '');
    const rendered = emailLayout(
      `[Corvo] Nova sugestão no roadmap: ${item.title}`,
      [
        paragraph(
          'Um cliente sugeriu uma funcionalidade e ela espera sua aprovação.',
        ),
        paragraph(`Título: ${item.title}`),
        paragraph(`Descrição: ${item.description}`),
        paragraph(`Aprovar ou recusar: ${base}/admin/roadmap`),
      ],
      { logo: false },
    );
    for (const to of recipients) {
      try {
        await this.email.enqueueNotice(to, rendered);
      } catch (error: unknown) {
        this.logger.error(
          { event: 'roadmap_notice_failed', itemId: item.id, err: error },
          'Could not queue the roadmap suggestion e-mail',
        );
      }
    }
  }
}
