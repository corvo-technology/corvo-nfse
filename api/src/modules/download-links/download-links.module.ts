import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SecretsCipherService } from '@/infra/shared/secrets-cipher.service';
import { DownloadLinkService } from './download-link.service';
import { DownloadLinkRepository } from './infra/download-link.repository';
import { InvoiceDownloadLinkOrmEntity } from './infra/invoice-download-link.orm-entity';

/**
 * The permanent download links that the invoice e-mails carry. Loaded by the API and the worker:
 * the worker makes the link when it sends the e-mail, the API serves the page (`DownloadPageModule`).
 */
@Module({
  imports: [TypeOrmModule.forFeature([InvoiceDownloadLinkOrmEntity])],
  providers: [
    DownloadLinkRepository,
    DownloadLinkService,
    SecretsCipherService,
  ],
  exports: [DownloadLinkService],
})
export class DownloadLinksModule {}
