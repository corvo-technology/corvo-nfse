import { Module } from '@nestjs/common';
import { EmailModule } from '@/modules/email/email.module';
import { PlatformAdminCoreModule } from '@/modules/platform-admin/platform-admin-core.module';
import { SecurityModule } from '@/modules/security/security.module';
import { IS_SELF_HOSTED } from '@/shared/deployment-mode';
import { ImplementationRequestAdminService } from './application/implementation-request-admin.service';
import { ImplementationRequestService } from './application/implementation-request.service';
import { ImplementationRequestAdminAudit } from './domain/implementation-request-admin-audit';
import { ImplementationRequestRepository } from './domain/implementation-request.repository';
import { PlatformImplementationRequestsController } from './http/implementation-requests-admin.controller';
import { ImplementationRequestsController } from './http/implementation-requests.controller';
import { PlatformImplementationRequestAdminAudit } from './infra/platform-implementation-request-admin-audit';
import { TypeOrmImplementationRequestRepository } from './infra/typeorm-implementation-request.repository';

/** Corvo's own sales form: a self-hosted install has no route for it (404). */
@Module({
  imports: [EmailModule, SecurityModule, PlatformAdminCoreModule],
  controllers: IS_SELF_HOSTED
    ? []
    : [
        ImplementationRequestsController,
        PlatformImplementationRequestsController,
      ],
  providers: IS_SELF_HOSTED
    ? []
    : [
        {
          provide: ImplementationRequestRepository,
          useClass: TypeOrmImplementationRequestRepository,
        },
        {
          provide: ImplementationRequestAdminAudit,
          useClass: PlatformImplementationRequestAdminAudit,
        },
        ImplementationRequestService,
        ImplementationRequestAdminService,
      ],
})
export class ImplementationRequestsModule {}
