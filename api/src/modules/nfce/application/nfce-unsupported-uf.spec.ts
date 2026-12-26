import { ConfigService } from '@nestjs/config';
import { TableAuthorityEndpointResolver } from '@/infra/external/nfe/sefaz/endpoints';
import { NfeEmissionPreconditions } from '@/modules/fiscal-core/application/nfe-emission-preconditions';
import { NfeIntakeService } from '@/modules/nfe/application/nfe-intake.service';
import { NFCE_ANONIMA } from '@/modules/nfe/domain/builder/__fixtures__/inputs';
import { NfceIntakeService } from './nfce-intake.service';
import { NfcePreparation } from './nfce-preparation.service';

describe('NFC-e intake for an unconfigured SVRS UF', () => {
  it.each(['test', 'live'] as const)(
    'rejects AC before creating or queueing a note in %s, even though SVRS resolves',
    async (environment) => {
      const endpoint = new TableAuthorityEndpointResolver().resolve({
        uf: 'AC',
        model: 65,
        tpAmb: environment === 'test' ? 2 : 1,
        tpEmis: 1,
        service: 'NfeAutorizacao',
      });
      expect(endpoint.authority).toBe('SVRS');

      const company = {
        id: NFCE_ANONIMA.companyId,
        certificateId: null,
        municipalityCode: '1200401',
        addressState: 'AC',
        addressStreet: 'Rua de Teste',
        addressNumber: '1',
        addressDistrict: 'Centro',
        addressZip: '69900000',
      };
      const preparation = new NfcePreparation(
        { findById: jest.fn().mockResolvedValue(company) } as never,
        {
          find: jest
            .fn()
            .mockResolvedValue({ stateRegistration: '0100482300112', crt: 1 }),
        } as never,
        new NfeEmissionPreconditions(
          new ConfigService({ NFE_PRODUCTION_ENABLED: true }),
        ),
        {} as never,
        {} as never,
      );
      const save = jest.fn();
      const execute = jest.fn();
      const enqueue = jest.fn();
      const sharedIntake = new NfeIntakeService(
        {} as never,
        {
          findByIdempotencyKey: jest.fn().mockResolvedValue(null),
          save,
        } as never,
        { execute } as never,
        {} as never,
        {} as never,
        { enqueue } as never,
        {} as never,
        {} as never,
      );
      const service = new NfceIntakeService(preparation, sharedIntake);
      await expect(
        service.submit(
          '11111111-1111-4111-8111-111111111111',
          environment,
          NFCE_ANONIMA,
          'unsupported-ac',
        ),
      ).rejects.toMatchObject({
        status: 422,
        response: {
          code: 'UF_NOT_ENABLED',
          type: 'configuration',
          details: { uf: 'AC' },
        },
      });
      expect(execute).not.toHaveBeenCalled();
      expect(save).not.toHaveBeenCalled();
      expect(enqueue).not.toHaveBeenCalled();
    },
  );
});
