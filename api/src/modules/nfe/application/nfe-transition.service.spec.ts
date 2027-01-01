import { InMemoryUnitOfWork } from '@/infra/transactions/testing/in-memory-unit-of-work';
import {
  ImmediateUnitOfWork,
  type UnitOfWorkPort,
} from '@/infra/transactions/unit-of-work.port';
import { NfeDocument } from '../domain/nfe-document';
import { documentParams } from '../testing/document-fixture';
import { NfeTransitionService, nfeEventName } from './nfe-transition.service';

function build(
  stored: NfeDocument | null,
  extras: {
    unitOfWork?: UnitOfWorkPort;
    eventBus?: { publishBestEffort: jest.Mock };
  } = {},
) {
  const calls: string[] = [];
  const documents = {
    findById: jest.fn().mockResolvedValue(stored),
    save: jest.fn().mockImplementation(() => {
      calls.push('save');
      return Promise.resolve();
    }),
    appendHistory: jest.fn().mockImplementation(() => {
      calls.push('history');
      return Promise.resolve();
    }),
  };
  const ledger = {
    settle: jest.fn().mockImplementation(() => {
      calls.push('settle');
      return Promise.resolve();
    }),
  };
  const outbox = {
    enqueue: jest.fn().mockImplementation(() => {
      calls.push('outbox');
      return Promise.resolve(true);
    }),
  };
  const webhooks = {
    publish: jest.fn().mockImplementation(() => {
      calls.push('webhook');
      return Promise.resolve();
    }),
  };
  const cache = { delete: jest.fn().mockResolvedValue(undefined) };
  const service = new NfeTransitionService(
    extras.unitOfWork ?? new ImmediateUnitOfWork(),
    { locked: <T>(_t: string, work: () => Promise<T>) => work() } as never,
    documents as never,
    ledger as never,
    outbox as never,
    webhooks as never,
    cache as never,
    extras.eventBus as never,
  );
  return { service, documents, ledger, outbox, webhooks, cache, calls };
}

describe('nfeEventName', () => {
  it('names the event by model', () => {
    expect(nfeEventName(55, 'document.authorized')).toBe(
      'nfe.document.authorized',
    );
    expect(nfeEventName(65, 'document.authorized')).toBe(
      'nfce.document.authorized',
    );
    expect(nfeEventName(65, 'inutilization.completed')).toBe(
      'nfce.inutilization.completed',
    );
  });
});

const keyOf = (doc: NfeDocument) => ({
  id: doc.id,
  tenantId: doc.tenantId,
  environment: doc.environment,
});

describe('NfeTransitionService', () => {
  it('writes state, history, messages and credit in one go, then the webhook', async () => {
    const doc = NfeDocument.create(documentParams());
    doc.transitionTo('processing');
    const f = build(doc);
    const message = {
      tenantId: doc.tenantId,
      environment: doc.environment,
      type: 'nfe.prepare_documents',
      aggregateId: doc.id,
      payload: { documentId: doc.id },
      dedupeKey: `prepare:${doc.id}`,
    };
    const result = await f.service.apply(keyOf(doc), 'authorized', {
      info: { cStat: '100', xMotivo: 'Autorizado o uso da NF-e' },
      change: (d) =>
        d.recordAuthorization({
          accessKey: '3'.repeat(44),
          protocol: '135260000000001',
          protNFeXml: '<protNFe/>',
        }),
      messages: [message],
    });
    expect(result.applied).toBe(true);
    expect(f.calls).toEqual(['save', 'history', 'outbox', 'settle', 'webhook']);
    expect(f.ledger.settle).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'nfe', id: doc.id }),
      'processing',
      'authorized',
    );
    expect(f.webhooks.publish).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'nfe', id: doc.id }),
      'nfe.document.authorized',
      expect.objectContaining({
        status: 'authorized',
        protocol: '135260000000001',
      }),
    );
    expect(result.document.toSnapshot()).toMatchObject({
      status: 'authorized',
      protocol: '135260000000001',
      protNfeXml: '<protNFe/>',
    });
  });

  it('a NFC-e (model 65) settles the credit and sends the webhook as nfce', async () => {
    const doc = NfeDocument.create(documentParams({ model: 65 }));
    doc.transitionTo('processing');
    const f = build(doc);
    await f.service.apply(keyOf(doc), 'authorized', {});
    expect(f.ledger.settle).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'nfce', id: doc.id }),
      'processing',
      'authorized',
    );
    expect(f.webhooks.publish).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'nfce', id: doc.id }),
      'nfce.document.authorized',
      expect.anything(),
    );
  });

  it('does nothing when the stored state already is the destination (the once-only latch)', async () => {
    const doc = NfeDocument.create(documentParams());
    doc.transitionTo('processing');
    doc.transitionTo('authorized');
    const f = build(doc);
    const change = jest.fn();
    const result = await f.service.apply(keyOf(doc), 'authorized', { change });
    expect(result.applied).toBe(false);
    expect(change).not.toHaveBeenCalled();
    expect(f.calls).toEqual([]);
  });

  it('does nothing when the stored state is not an allowed origin', async () => {
    const doc = NfeDocument.create(documentParams());
    doc.transitionTo('processing');
    doc.transitionTo('rejected');
    const f = build(doc);
    const result = await f.service.apply(keyOf(doc), 'processing', {
      from: ['queued', 'retry_pending'],
    });
    expect(result.applied).toBe(false);
    expect(f.calls).toEqual([]);
  });

  it('sends no webhook for states without an event, and none for a test document balance cache', async () => {
    const doc = NfeDocument.create(documentParams());
    const f = build(doc);
    await f.service.apply(keyOf(doc), 'processing');
    expect(f.webhooks.publish).not.toHaveBeenCalled();
    expect(f.cache.delete).not.toHaveBeenCalled();
  });

  it('invalidates the credit balance of a live document', async () => {
    const doc = NfeDocument.create(documentParams({ environment: 'live' }));
    const f = build(doc);
    await f.service.apply(keyOf(doc), 'processing');
    expect(f.cache.delete).toHaveBeenCalledWith(
      `credit:balance:${doc.tenantId}`,
    );
  });

  it('a state the machine does not allow fails before writing anything', async () => {
    const doc = NfeDocument.create(documentParams());
    const f = build(doc);
    await expect(f.service.apply(keyOf(doc), 'authorized')).rejects.toThrow(
      'Invalid NF-e transition',
    );
    expect(f.calls).toEqual([]);
  });

  describe('inside an outer transaction', () => {
    const liveDocument = () => {
      const doc = NfeDocument.create(documentParams({ environment: 'live' }));
      doc.transitionTo('processing');
      return doc;
    };

    it('invalidates the balance and publishes the usage event only after the outer commit', async () => {
      const doc = liveDocument();
      const unitOfWork = new InMemoryUnitOfWork();
      const eventBus = { publishBestEffort: jest.fn() };
      const f = build(doc, { unitOfWork, eventBus });
      f.cache.delete.mockImplementation(() => {
        f.calls.push(`cache@${unitOfWork.log.join(',')}`);
        return Promise.resolve();
      });
      eventBus.publishBestEffort.mockImplementation(() => {
        f.calls.push(`event@${unitOfWork.log.join(',')}`);
      });
      await unitOfWork.execute(async () => {
        await f.service.apply(keyOf(doc), 'authorized', {});
        expect(f.cache.delete).not.toHaveBeenCalled();
        expect(eventBus.publishBestEffort).not.toHaveBeenCalled();
      });
      expect(f.calls.slice(-2)).toEqual(['cache@commit', 'event@commit']);
      expect(eventBus.publishBestEffort).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'billing.credits.usage_changed',
          tenantId: doc.tenantId,
        }),
      );
    });

    it('publishes nothing when the outer transaction rolls back', async () => {
      const doc = liveDocument();
      const eventBus = { publishBestEffort: jest.fn() };
      const unitOfWork = new InMemoryUnitOfWork();
      const g = build(doc, { unitOfWork, eventBus });
      await expect(
        unitOfWork.execute(async () => {
          await g.service.apply(keyOf(doc), 'authorized', {});
          throw new Error('abort');
        }),
      ).rejects.toThrow('abort');
      expect(g.cache.delete).not.toHaveBeenCalled();
      expect(eventBus.publishBestEffort).not.toHaveBeenCalled();
    });

    it('still sends the webhook right away, as before', async () => {
      const doc = liveDocument();
      const unitOfWork = new InMemoryUnitOfWork();
      const f = build(doc, { unitOfWork });
      await unitOfWork.execute(async () => {
        await f.service.apply(keyOf(doc), 'authorized', {});
        expect(f.webhooks.publish).toHaveBeenCalledTimes(1);
      });
    });

    it('outside a transaction publishes at once', async () => {
      const doc = liveDocument();
      const eventBus = { publishBestEffort: jest.fn() };
      const f = build(doc, { eventBus });
      await f.service.apply(keyOf(doc), 'authorized', {});
      expect(f.cache.delete).toHaveBeenCalledTimes(1);
      expect(eventBus.publishBestEffort).toHaveBeenCalledTimes(1);
    });
  });
});
