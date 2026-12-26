import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Header,
  HttpCode,
  Post,
  Req,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { RequestWithAuthContext } from '@/modules/auth/auth-context';
import { RequirePermission } from '@/modules/auth/require-permission.decorator';
import { AllowedWhileDeleting } from '@/modules/auth/allowed-while-deleting.decorator';
import { resolveClientIp } from '@/shared/http/client-ip';
import { data } from '@/shared/http/response';
import { AccountDeletionService } from '../application/account-deletion.service';
import { ConfirmDeletionDto, DeletionCodeDto } from './account-deletion.dto';

type Request = RequestWithAuthContext & { authMode?: string };

/**
 * Deleting a workspace or the account. Only a browser session (with CSRF on writes): no API key,
 * no MCP, not in the public API contract.
 */
@ApiExcludeController()
@AllowedWhileDeleting()
@Controller('account-deletion')
export class AccountDeletionController {
  constructor(private readonly deletion: AccountDeletionService) {}

  private session(req: Request) {
    const context = req.authContext;
    if (
      !context?.authUserId ||
      req.authMode !== 'cookie' ||
      context.principalType !== 'tenant_member' ||
      context.mcpConnectionId
    )
      throw new ForbiddenException({
        code: 'DELETION_SESSION_REQUIRED',
        message: 'Only a person signed in to the dashboard can do this',
      });
    return { userId: context.authUserId, tenantId: context.activeTenantId };
  }

  @Get()
  @Header('Cache-Control', 'no-store')
  async status(@Req() req: Request) {
    const { userId, tenantId } = this.session(req);
    return data(await this.deletion.status(userId, tenantId));
  }

  @Post('code')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async code(@Req() req: Request, @Body() body: DeletionCodeDto) {
    const { userId, tenantId } = this.session(req);
    return data(
      await this.deletion.sendCode(
        userId,
        tenantId,
        body.target,
        resolveClientIp(req as never),
      ),
    );
  }

  @Post('workspace')
  @RequirePermission('settings.manage')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async deleteWorkspace(@Req() req: Request, @Body() body: ConfirmDeletionDto) {
    const { userId, tenantId } = this.session(req);
    return data(await this.deletion.deleteWorkspace(userId, tenantId, body));
  }

  @Delete('workspace')
  @RequirePermission('settings.manage')
  async cancelWorkspace(@Req() req: Request) {
    const { userId, tenantId } = this.session(req);
    return data(await this.deletion.cancelWorkspace(userId, tenantId));
  }

  @Post('account')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async deleteAccount(@Req() req: Request, @Body() body: ConfirmDeletionDto) {
    const { userId, tenantId } = this.session(req);
    return data(await this.deletion.deleteAccount(userId, tenantId, body));
  }

  @Delete('account')
  async cancelAccount(@Req() req: Request) {
    const { userId, tenantId } = this.session(req);
    return data(await this.deletion.cancelAccount(userId, tenantId));
  }
}
