import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CompanyModule } from '@/modules/company/company.module';
import { NfeMarketplacesService } from './application/nfe-marketplaces.service';
import { INfeMarketplaceRepository } from './domain/nfe-marketplace';
import { NfeMarketplacesController } from './http/nfe-marketplaces.controller';
import { NfeMarketplaceOrmEntity } from './infra/nfe-marketplace.orm-entity';
import { TypeOrmNfeMarketplaceRepository } from './infra/typeorm-nfe-marketplace.repository';

@Module({
  imports: [CompanyModule, TypeOrmModule.forFeature([NfeMarketplaceOrmEntity])],
  controllers: [NfeMarketplacesController],
  providers: [
    NfeMarketplacesService,
    {
      provide: INfeMarketplaceRepository,
      useClass: TypeOrmNfeMarketplaceRepository,
    },
  ],
  exports: [NfeMarketplacesService],
})
export class NfeMarketplacesModule {}
