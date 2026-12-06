import { Module, forwardRef } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CertificateOrmEntity } from './infra/certificate.orm-entity';
import { TypeOrmCertificateRepository } from './infra/typeorm-certificate.repository';
import { CertificateEncryptor } from './infra/aes-encryptor';
import { ICertificateRepository } from './domain/certificate.repository';
import { CertificateParserService } from './domain/certificate-parser.service';
import { CertificateService } from './application/certificate.service';
import { WorkspaceSettingsService } from './application/workspace-settings.service';
import { CertificateResolver } from './application/certificate-resolver';
import { OwnCertificateStrategy } from './application/own-certificate.strategy';
import { ProxyCertificateStrategy } from './application/proxy-certificate.strategy';
import { CertificateController } from './http/certificate.controller';
import { TenantCertificateController } from './http/tenant-certificate.controller';
import { TenantSettingsController } from '@/modules/auth/http/tenant-settings.controller';
import { AuthModule } from '@/modules/auth/auth.module';
import { CompanyModule } from '@/modules/company/company.module';
import { CertificateExpiryScheduler } from './jobs/certificate-expiry.scheduler';

@Module({
  imports: [
    TypeOrmModule.forFeature([CertificateOrmEntity]),
    forwardRef(() => CompanyModule),
    AuthModule,
  ],
  controllers: [
    CertificateController,
    TenantCertificateController,
    // The office-mode switch needs the certificate repository; AuthModule cannot import this module.
    TenantSettingsController,
  ],
  providers: [
    { provide: ICertificateRepository, useClass: TypeOrmCertificateRepository },
    CertificateParserService,
    CertificateEncryptor,
    CertificateService,
    WorkspaceSettingsService,
    OwnCertificateStrategy,
    ProxyCertificateStrategy,
    CertificateResolver,
    CertificateExpiryScheduler,
  ],
  exports: [
    CertificateService,
    WorkspaceSettingsService,
    CertificateResolver,
    ICertificateRepository,
    CertificateParserService,
  ],
})
export class CertificateModule {}
