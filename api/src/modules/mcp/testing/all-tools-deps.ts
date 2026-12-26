import 'reflect-metadata';
import { McpService } from '../mcp.service';
import { McpAccount } from '../tools/account-access';

/** Empty constructor arguments that still register every tool (the referral program on). */
export function allToolsDeps(): unknown[] {
  const types = Reflect.getMetadata(
    'design:paramtypes',
    McpService,
  ) as unknown[];
  return types.map((type) =>
    type === McpAccount
      ? { referrals: {}, rules: { current: () => ({ enabled: true }) } }
      : {},
  );
}
