import { LifecycleEmailLedger } from './lifecycle-email.ledger';

jest.mock('@/infra/persistence/typeorm/tenant-context.storage', () => ({
  runWithTenant: <T>(_tenant: string, work: () => T): T => work(),
}));

describe('LifecycleEmailLedger.countSince', () => {
  it('leaves the weekly summary out of the one-a-day count', async () => {
    const conditions: string[] = [];
    const builder = {
      where: jest.fn(),
      andWhere: jest.fn((condition: string) => {
        conditions.push(condition);
        return builder;
      }),
      getCount: jest.fn().mockResolvedValue(0),
    };
    builder.where.mockReturnValue(builder);
    const ledger = new LifecycleEmailLedger({
      repository: () => ({ createQueryBuilder: () => builder }),
    } as never);
    await ledger.countSince('tenant', new Date());
    expect(conditions).toContain("sent.kind <> 'weekly-summary'");
  });
});
