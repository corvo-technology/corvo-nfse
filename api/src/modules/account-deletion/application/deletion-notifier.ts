import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { deletionNoticeEmail } from '@/infra/external/email/email-templates';
import { EmailService } from '@/modules/email/application/email.service';
import { type DeletionScope, DeletionStore } from '../infra/deletion.store';

/** Queues the recorded e-mails. Each is claimed first, so it goes out at most once. */
@Injectable()
export class DeletionNotifier {
  private readonly logger = new Logger(DeletionNotifier.name);

  constructor(
    private readonly store: DeletionStore,
    private readonly email: EmailService,
    private readonly config: ConfigService,
  ) {}

  async flush(): Promise<void> {
    for (const notice of await this.store.pendingNotices()) {
      if (!(await this.store.claimNotice(notice.id))) continue;
      try {
        await this.email.enqueueNotice(
          notice.email,
          deletionNoticeEmail({
            kind: notice.kind,
            target: notice.target,
            workspaceName: notice.workspaceName,
            scheduledAt: new Date(notice.scheduledAt),
            settingsUrl: this.settingsUrl(notice.target),
          }),
        );
        await this.store.eraseNotice(notice.id);
      } catch (error) {
        await this.store.releaseNotice(notice.id);
        this.logger.error({
          event: 'deletion_notice_failed',
          noticeId: notice.id,
          error: String(error),
        });
      }
    }
  }

  /** Each deletion is undone on its own tab of Configurações. */
  private settingsUrl(target: DeletionScope): string {
    const appUrl = (
      this.config.get<string>('APP_URL') || 'https://www.corvo.tech/app'
    )
      .replace(/\/+$/, '')
      .replace(/\/app$/, '');
    return `${appUrl}/app/settings${target === 'workspace' ? '/workspace' : ''}`;
  }
}
