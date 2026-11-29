import { NfeTimelineService } from './nfe-timeline.service';

describe('NfeTimelineService.fiscalEvents', () => {
  it('shows the correction letters with sequence, text, status, protocol and date', async () => {
    const created = new Date('2026-11-28T10:00:00Z');
    const events = {
      list: jest.fn().mockResolvedValue([
        {
          id: 'ev-1',
          tenantId: 'tenant-1',
          documentId: 'doc-1',
          tpEvento: '110110',
          nSeq: 1,
          status: 'registered',
          protocol: '135260000000001',
          text: 'Corrigir o endereço de entrega',
          requestXml: '<evento/>',
          procXml: '<procEvento/>',
          xmlPath: null,
          cStat: '135',
          xMotivo: 'Evento registrado e vinculado a NF-e',
          createdAt: created,
          updatedAt: created,
        },
      ]),
    };
    const service = new NfeTimelineService({} as never, events as never);

    const [letter] = await service.fiscalEvents('doc-1', 'tenant-1');

    expect(events.list).toHaveBeenCalledWith('doc-1', 'tenant-1');
    expect(letter).toMatchObject({
      type: 'correction',
      sequence: 1,
      status: 'registered',
      protocol: '135260000000001',
      text: 'Corrigir o endereço de entrega',
      createdAt: created,
    });
    expect(JSON.stringify(letter)).not.toContain('<evento');
  });
});
