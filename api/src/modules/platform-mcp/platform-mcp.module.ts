import {
  Module,
  type MiddlewareConsumer,
  type NestModule,
} from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthOAuthClientOrmEntity } from '@/infra/persistence/typeorm/entities/auth.orm-entities';
import { McpUrlService } from '@/modules/mcp/mcp-urls.service';
import { PlatformAdminCoreModule } from '@/modules/platform-admin/platform-admin-core.module';
import { PlatformAttentionModule } from '@/modules/platform-admin/platform-attention.module';
import { PlatformContingencyModule } from '@/modules/platform-admin/platform-contingency.module';
import { PlatformOverviewModule } from '@/modules/platform-admin/platform-overview.module';
import { PlatformRoadmapModule } from '@/modules/platform-admin/platform-roadmap.module';
import { PlatformUserDetailModule } from '@/modules/platform-admin/platform-user-detail.module';
import { PlatformUsersModule } from '@/modules/platform-admin/platform-users.module';
import { OtpModule } from '@/modules/security/otp/otp.module';
import { PlatformMcpAuditService } from './platform-mcp-audit.service';
import { PlatformMcpAuthGuard } from './platform-mcp-auth.guard';
import { PlatformMcpAuthService } from './platform-mcp-auth.service';
import { PlatformMcpConfirmationService } from './platform-mcp-confirmation.service';
import { PlatformMcpConnectionsController } from './platform-mcp-connections.controller';
import { PlatformMcpConsentController } from './platform-mcp-consent.controller';
import { PlatformMcpDiscoveryController } from './platform-mcp-discovery.controller';
import { PlatformMcpEnabledMiddleware } from './platform-mcp-enabled.middleware';
import { PlatformMcpOAuthController } from './platform-mcp-oauth.controller';
import { PlatformMcpController } from './platform-mcp.controller';
import { PlatformMcpStore } from './platform-mcp.store';
import { PlatformMcpToolsService } from './platform-mcp.tools';
import { TypeOrmPlatformMcpStore } from './typeorm-platform-mcp.store';

const controllers = [
  PlatformMcpController,
  PlatformMcpOAuthController,
  PlatformMcpDiscoveryController,
  PlatformMcpConsentController,
  PlatformMcpConnectionsController,
];

/** The administrative MCP server. API only, off unless PLATFORM_MCP_ENABLED. */
@Module({
  imports: [
    TypeOrmModule.forFeature([AuthOAuthClientOrmEntity]),
    PlatformAdminCoreModule,
    PlatformOverviewModule,
    PlatformUsersModule,
    PlatformUserDetailModule,
    PlatformAttentionModule,
    PlatformContingencyModule,
    PlatformRoadmapModule,
    OtpModule,
  ],
  controllers,
  providers: [
    McpUrlService,
    PlatformMcpAuditService,
    PlatformMcpAuthService,
    PlatformMcpAuthGuard,
    PlatformMcpConfirmationService,
    PlatformMcpToolsService,
    { provide: PlatformMcpStore, useClass: TypeOrmPlatformMcpStore },
  ],
})
export class PlatformMcpModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(PlatformMcpEnabledMiddleware).forRoutes(...controllers);
  }
}
