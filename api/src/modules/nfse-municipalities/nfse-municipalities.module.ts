import { Module } from '@nestjs/common';
import { IS_SELF_HOSTED } from '@/shared/deployment-mode';
import { NfseMunicipalitiesService } from './application/nfse-municipalities.service';
import { MunicipalityListRepository } from './domain/municipality-list.repository';
import { PublicNfseMunicipalitiesController } from './http/public-nfse-municipalities.controller';
import { NfseMunicipalityListRepository } from './infra/nfse-municipality-list.repository';
import { NfsePanelClient } from './infra/panel.client';

/** Cloud only: a self-hosted install has no route (404) and the site keeps the repository file. */
@Module({
  controllers: IS_SELF_HOSTED ? [] : [PublicNfseMunicipalitiesController],
  providers: [
    NfsePanelClient,
    {
      provide: MunicipalityListRepository,
      useClass: NfseMunicipalityListRepository,
    },
    NfseMunicipalitiesService,
  ],
  exports: [NfseMunicipalitiesService],
})
export class NfseMunicipalitiesModule {}
