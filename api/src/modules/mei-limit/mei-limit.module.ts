import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CompanyModule } from '@/modules/company/company.module';
import { MeiLimitService } from './application/mei-limit.service';
import { MeiLimitController } from './http/mei-limit.controller';
import { MeiLimitNoticeOrmEntity } from './infra/mei-limit-notice.orm-entity';
import { IMeiLimitRepository } from './domain/mei-limit.repository';
import { MeiLimitRepository } from './infra/mei-limit.repository';
import { MeiManualRevenueOrmEntity } from './infra/mei-manual-revenue.orm-entity';
import { PortalIssuedNoteOrmEntity } from './infra/portal-issued-note.orm-entity';

/** The yearly revenue limit of a MEI: the figures, the manual revenue and the warnings at emission. */
@Module({
  imports: [
    CompanyModule,
    TypeOrmModule.forFeature([
      MeiManualRevenueOrmEntity,
      MeiLimitNoticeOrmEntity,
      PortalIssuedNoteOrmEntity,
    ]),
  ],
  controllers: [MeiLimitController],
  providers: [
    { provide: IMeiLimitRepository, useClass: MeiLimitRepository },
    MeiLimitService,
  ],
  exports: [MeiLimitService, IMeiLimitRepository],
})
export class MeiLimitModule {}
