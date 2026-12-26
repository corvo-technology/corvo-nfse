import { ConfigService } from '@nestjs/config';
import { NfeEmissionPreconditions } from '@/modules/fiscal-core/application/nfe-emission-preconditions';
import { NfeIntakeService } from '@/modules/nfe/application/nfe-intake.service';
import { NFCE_ANONIMA } from '@/modules/nfe/domain/builder/__fixtures__/inputs';
import { NfceIntakeService } from './nfce-intake.service';
import { NfcePreparation } from './nfce-preparation.service';

describe('NFC-e intake for an unconfigured UF', () => {
  it.each([
    ['AM', 'test'],
    ['AM', 'live'],
    ['MA', 'test'],
    ['MA', 'live'],
  ] as const)(
    'rejects %s before creating or queueing a note in %s',
    async (uf, environment) => {
      const company = {
        id: NFCE_ANONIMA.companyId,
        certificateId: null,
        municipalityCode: uf === 'AM' ? '1302603' : '2111300',
        addressState: uf,
        addressStreet: 'Rua de Teste',
        addressNumber: '1',
        addressDistrict: 'Centro',
        addressZip: uf === 'AM' ? '69005000' : '65010000',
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
          `unsupported-${uf}`,
        ),
      ).rejects.toMatchObject({
        status: 422,
        response: {
          code: 'UF_NOT_ENABLED',
          type: 'configuration',
          details: { uf },
        },
      });
      expect(execute).not.toHaveBeenCalled();
      expect(save).not.toHaveBeenCalled();
      expect(enqueue).not.toHaveBeenCalled();
    },
  );
});
