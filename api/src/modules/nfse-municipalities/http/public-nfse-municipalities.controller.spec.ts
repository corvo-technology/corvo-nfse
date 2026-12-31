import { Reflector } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { PUBLIC_ROUTE_KEY } from '@/modules/auth/application/public-route.decorator';
import { ResponseInterceptor } from '@/shared/http/response.interceptor';
import { NfseMunicipalitiesService } from '../application/nfse-municipalities.service';
import { toMunicipalityList } from '../domain/municipality-list';
import { PublicNfseMunicipalitiesController } from './public-nfse-municipalities.controller';

const list = toMunicipalityList(
  [[1200013, 'Acrelândia', 'AC', 1, '2026-01-19']],
  '2027-01-01',
);

async function appWith(current: unknown) {
  const module = await Test.createTestingModule({
    controllers: [PublicNfseMunicipalitiesController],
    providers: [
      {
        provide: NfseMunicipalitiesService,
        useValue: { current: () => Promise.resolve(current) },
      },
    ],
  }).compile();
  const app = module.createNestApplication<NestExpressApplication>();
  app.useGlobalInterceptors(new ResponseInterceptor(new Reflector()));
  await app.init();
  return app;
}

describe('GET /public/nfse-municipalities', () => {
  it('answers the list in the shape of the site file, cacheable', async () => {
    const app = await appWith(list);
    const res = await request(app.getHttpServer())
      .get('/public/nfse-municipalities')
      .expect(200);
    expect(res.body).toEqual(list);
    expect(res.headers['cache-control']).toBe('public, max-age=3600');
    expect(res.headers.etag).toBeDefined();
    await app.close();
  });

  it('is 404 before the first good list', async () => {
    const app = await appWith(null);
    await request(app.getHttpServer())
      .get('/public/nfse-municipalities')
      .expect(404);
    await app.close();
  });

  it('only reads, and needs no login', async () => {
    const app = await appWith(list);
    await request(app.getHttpServer())
      .post('/public/nfse-municipalities')
      .expect(404);
    expect(
      new Reflector().get(PUBLIC_ROUTE_KEY, PublicNfseMunicipalitiesController),
    ).toBeTruthy();
    await app.close();
  });
});
