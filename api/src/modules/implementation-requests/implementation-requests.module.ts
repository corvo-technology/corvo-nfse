import { Module } from '@nestjs/common';
import { EmailModule } from '@/modules/email/email.module';
import { SecurityModule } from '@/modules/security/security.module';
import { IS_SELF_HOSTED } from '@/shared/deployment-mode';
import { ImplementationRequestService } from './application/implementation-request.service';
import { ImplementationRequestsController } from './http/implementation-requests.controller';

/** Corvo's own sales form: a self-hosted install has no route for it (404). */
@Module({
  imports: [EmailModule, SecurityModule],
  controllers: IS_SELF_HOSTED ? [] : [ImplementationRequestsController],
  providers: IS_SELF_HOSTED ? [] : [ImplementationRequestService],
})
export class ImplementationRequestsModule {}
