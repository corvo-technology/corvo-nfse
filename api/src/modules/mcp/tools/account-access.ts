import { Injectable, Optional } from '@nestjs/common';
import { AuthUserService } from '@/modules/auth/application/auth-user.service';
import { InvitationService } from '@/modules/auth/application/invitation.service';
import { InviteMemberService } from '@/modules/auth/application/invite-member.service';
import { MembershipService } from '@/modules/auth/application/membership.service';
import { WorkspaceService } from '@/modules/auth/application/workspace.service';
import { ReferralAccountService } from '@/modules/referrals/application/referral-account.service';
import { ReferralRulesService } from '@/modules/referrals/application/referral-rules.service';
import { RedisRateLimiter } from '@/shared/http/redis-rate-limiter';
import { McpUrlService } from '../mcp-urls.service';

/** The services behind the referral, workspace and team tools. */
@Injectable()
export class McpAccount {
  constructor(
    readonly workspaces: WorkspaceService,
    readonly memberships: MembershipService,
    readonly members: InviteMemberService,
    readonly invitations: InvitationService,
    readonly users: AuthUserService,
    readonly limiter: RedisRateLimiter,
    readonly urls: McpUrlService,
    readonly rules: ReferralRulesService,
    /** Absent in a self-hosted install, which has no referral program. */
    @Optional() readonly referrals?: ReferralAccountService,
  ) {}
}
