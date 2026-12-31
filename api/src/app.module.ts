import { TenantDatabaseInterceptor } from '@/shared/http/tenant-database.interceptor';
import { PreAuthRateLimitGuard } from '@/shared/http/rate-limit.guard';
import { ResponseInterceptor } from '@/shared/http/response.interceptor';
import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';

import { AppConfigModule } from '@/infra/config/config.module';
import { AppLoggingModule } from '@/infra/logging/logging.module';
import { AppRedisModule } from '@/infra/redis/redis.module';
import { AppDatabaseModule } from '@/infra/database/database.module';
import { TypeOrmPersistenceModule } from '@/infra/persistence/typeorm/typeorm-persistence.module';
import { AuthModule } from '@/modules/auth/auth.module';
import { CreditsModule } from '@/modules/credits/credits.module';
import { CreditsAlertsModule } from '@/modules/credits-alerts/credits-alerts.module';
import { WebhooksConfigModule } from '@/modules/webhooks-config/webhooks-config.module';
import { HealthModule } from '@/modules/health/health.module';
import { PublicStatusModule } from '@/modules/health/public-status.module';
import { SecurityModule } from '@/modules/security/security.module';
import { PlansModule } from '@/modules/plans/plans.module';
import { PlanController } from '@/modules/plans/http/plan.controller';
import { BillingModule } from '@/modules/billing/billing.module';
import { CompanyModule } from '@/modules/company/company.module';
import { MeiLimitModule } from '@/modules/mei-limit/mei-limit.module';
import { ServiceFavoritesModule } from '@/modules/service-favorites/service-favorites.module';
import { NfeMarketplacesModule } from '@/modules/nfe-marketplaces/nfe-marketplaces.module';
import { CertificateModule } from '@/modules/certificate/certificate.module';
import { InvoiceModule } from '@/modules/invoice/invoice.module';
import { InvoiceScheduleModule } from '@/modules/invoice-schedule/invoice-schedule.module';
import { ImportModule } from '@/modules/import/import.module';
import { IntegrationsModule } from '@/modules/integrations/integrations.module';
import { WooviConnectorModule } from '@/modules/integrations/connectors/woovi/woovi.module';
import { AbacatePayConnectorModule } from '@/modules/integrations/connectors/abacatepay/abacatepay.module';
import { PushinPayConnectorModule } from '@/modules/integrations/connectors/pushinpay/pushinpay.module';
import { StripeConnectorModule } from '@/modules/integrations/connectors/stripe/stripe.module';
import { AsaasConnectorModule } from '@/modules/integrations/connectors/asaas/asaas.module';
import { KiwifyConnectorModule } from '@/modules/integrations/connectors/kiwify/kiwify.module';
import { MonetizzeConnectorModule } from '@/modules/integrations/connectors/monetizze/monetizze.module';
import { HotmartConnectorModule } from '@/modules/integrations/connectors/hotmart/hotmart.module';
import { EduzzConnectorModule } from '@/modules/integrations/connectors/eduzz/eduzz.module';
import { PagarmeConnectorModule } from '@/modules/integrations/connectors/pagarme/pagarme.module';
import { MercadoPagoConnectorModule } from '@/modules/integrations/connectors/mercadopago/mercadopago.module';
import { PublicConfigModule } from '@/modules/public-config/public-config.module';
import { McpModule } from '@/modules/mcp/mcp.module';
import { PlatformAdminModule } from '@/modules/platform-admin/platform-admin.module';
import { PlatformMcpModule } from '@/modules/platform-mcp/platform-mcp.module';
import { RoadmapModule } from '@/modules/roadmap/roadmap.module';
import { ImplementationRequestsModule } from '@/modules/implementation-requests/implementation-requests.module';
import { AccountAuditModule } from '@/modules/account-audit/account-audit.module';
import { StorageModule } from '@/infra/storage/storage.module';
import { FiscalCoreModule } from '@/modules/fiscal-core/fiscal-core.module';
import { NfceModule } from '@/modules/nfce/nfce.module';
import { NfeModule } from '@/modules/nfe/nfe.module';
import { DownloadPageModule } from '@/modules/download-links/download-page.module';
import { NfseExternalModule } from '@/infra/external/nfse/nfse-external.module';
import { DomainExceptionFilter } from '@/shared/http/domain-exception.filter';
import { LifecycleEmailsModule } from '@/modules/lifecycle-emails/lifecycle-emails.module';
import { SentryModule } from '@/infra/observability/sentry.module';
import { ReferralsModule } from '@/modules/referrals/referrals.module';
import { AccountDeletionModule } from '@/modules/account-deletion/account-deletion.module';
import { NfseMunicipalitiesModule } from '@/modules/nfse-municipalities/nfse-municipalities.module';

@Module({
  imports: [
    SentryModule.forRoot('api'),

    AppConfigModule,
    AppLoggingModule,
    AppDatabaseModule,
    TypeOrmPersistenceModule,
    AppRedisModule,
    AccountAuditModule.forRoot('api'),
    AuthModule,
    HealthModule,
    PublicStatusModule,
    CreditsModule,
    CreditsAlertsModule,
    LifecycleEmailsModule,
    DownloadPageModule,
    WebhooksConfigModule,
    SecurityModule,
    PlansModule,
    BillingModule,
    CompanyModule,
    MeiLimitModule,
    ServiceFavoritesModule,
    NfeMarketplacesModule,
    CertificateModule,
    InvoiceModule,
    InvoiceScheduleModule,
    ImportModule,
    IntegrationsModule,
    WooviConnectorModule,
    AbacatePayConnectorModule,
    PushinPayConnectorModule,
    StripeConnectorModule,
    KiwifyConnectorModule,
    MonetizzeConnectorModule,
    AsaasConnectorModule,
    HotmartConnectorModule,
    EduzzConnectorModule,
    PagarmeConnectorModule,
    MercadoPagoConnectorModule,
    McpModule,
    PlatformAdminModule,
    PlatformMcpModule,
    RoadmapModule,
    ImplementationRequestsModule,
    PublicConfigModule,
    StorageModule.forRoot(),
    FiscalCoreModule,
    NfeModule,
    NfceModule,
    NfseExternalModule,
    ReferralsModule,
    AccountDeletionModule,
    NfseMunicipalitiesModule,
  ],
  controllers: [PlanController],
  providers: [
    {
      provide: APP_GUARD,
      useClass: PreAuthRateLimitGuard,
    },
    { provide: APP_INTERCEPTOR, useClass: TenantDatabaseInterceptor },
    { provide: APP_INTERCEPTOR, useClass: ResponseInterceptor },
    {
      provide: APP_FILTER,
      useClass: DomainExceptionFilter,
    },
  ],
})
export class AppModule {}
