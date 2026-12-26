import { LifecycleEmailLedger } from './lifecycle-email.ledger';

jest.mock('@/infra/persistence/typeorm/tenant-context.storage', () => ({
  runWithTenant: <T>(_tenant: string, work: () => T): T => work(),
}));

type Builder = {
  where: jest.Mock<Builder>;
  andWhere: jest.Mock<Builder, [string]>;
  getCount: jest.Mock<Promise<number>>;
};

describe('LifecycleEmailLedger.countSince', () => {
  it('leaves the weekly summary out of the one-a-day count', async () => {
    const conditions: string[] = [];
    const builder: Builder = {
      where: jest.fn<Builder, []>(),
      andWhere: jest.fn<Builder, [string]>(),
      getCount: jest.fn<Promise<number>, []>().mockResolvedValue(0),
    };
    builder.where.mockReturnValue(builder);
    builder.andWhere.mockImplementation((condition: string) => {
      conditions.push(condition);
      return builder;
    });
    const ledger = new LifecycleEmailLedger({
      repository: () => ({ createQueryBuilder: () => builder }),
    } as never);
    await ledger.countSince('tenant', new Date());
    expect(conditions).toContain("sent.kind <> 'weekly-summary'");
  });
});
