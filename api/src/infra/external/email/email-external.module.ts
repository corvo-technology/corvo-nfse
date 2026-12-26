import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  EMAIL_PROVIDER,
  NFSE_EMAIL_PROVIDER,
  type EmailProvider,
} from './email-provider';
import { GraphEmailProvider } from './graph-email.provider';
import { MillionSendEmailProvider } from './mmsend-email.provider';
import { SmtpEmailProvider } from './smtp-email.provider';

@Global()
@Module({
  providers: [
    {
      provide: EMAIL_PROVIDER,
      inject: [ConfigService],
      useFactory: (config: ConfigService): EmailProvider => {
        switch (config.get('EMAIL_PROVIDER')) {
          case 'smtp':
            return new SmtpEmailProvider(config);
          case 'graph':
            return new GraphEmailProvider(config);
          default:
            return new MillionSendEmailProvider(config);
        }
      },
    },
    {
      // Only NFS-e e-mails use it; without NFSE_SMTP_URL the processor falls back to EMAIL_PROVIDER.
      provide: NFSE_EMAIL_PROVIDER,
      inject: [ConfigService],
      useFactory: (config: ConfigService): EmailProvider | null => {
        const url = config.get<string>('NFSE_SMTP_URL');
        if (!url) return null;
        return new SmtpEmailProvider(config, {
          url,
          from: config.get<string>('NFSE_EMAIL_FROM'),
          label: 'NFSE_SMTP_URL',
        });
      },
    },
  ],
  exports: [EMAIL_PROVIDER, NFSE_EMAIL_PROVIDER],
})
export class EmailExternalModule {}
