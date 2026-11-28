import { Module } from '@nestjs/common';
import { CompanyModule } from '@/modules/company/company.module';
import { InvoiceModule } from '@/modules/invoice/invoice.module';
import { NfeModule } from '@/modules/nfe/nfe.module';
import { DownloadLinksModule } from './download-links.module';
import { DownloadPageService } from './download-page.service';
import { DownloadPageController } from './http/download-page.controller';

/** The public page and file redirects of the download links (`/d/:token`). The API only: the worker never serves them. */
@Module({
  imports: [DownloadLinksModule, InvoiceModule, NfeModule, CompanyModule],
  controllers: [DownloadPageController],
  providers: [DownloadPageService],
})
export class DownloadPageModule {}
