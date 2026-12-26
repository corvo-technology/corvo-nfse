import { Module } from '@nestjs/common';
import { OtpModule } from '@/modules/security/otp/otp.module';
import { AccountDeletionCoreModule } from './account-deletion-core.module';
import { AccountDeletionService } from './application/account-deletion.service';
import { AccountDeletionController } from './http/account-deletion.controller';

@Module({
  imports: [AccountDeletionCoreModule, OtpModule],
  controllers: [AccountDeletionController],
  providers: [AccountDeletionService],
})
export class AccountDeletionModule {}
