import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type {
  AuthContext,
  RequestWithAuthContext,
} from '@/modules/auth/auth-context';
import { data, type DataEnvelope } from '@/shared/http/response';
import {
  RoadmapService,
  type MemberRoadmapItem,
  type MySuggestion,
} from '../application/roadmap.service';
import { CreateRoadmapSuggestionDto } from './roadmap.dto';

type Member = { authUserId: string; tenantId: string };

/**
 * Roadmap for the logged-in member (dashboard). Not part of the public OpenAPI contract: only a cookie
 * session of a person with an active workspace may call it, an API key is refused (403).
 */
@ApiExcludeController()
@Controller('roadmap')
export class RoadmapController {
  constructor(private readonly roadmap: RoadmapService) {}

  private member(req: RequestWithAuthContext): Member {
    const context: AuthContext | undefined = req.authContext;
    if (!context)
      throw new UnauthorizedException({
        code: 'TENANT_CONTEXT_REQUIRED',
        message: 'Authentication context is required',
      });
    if (context.principalType !== 'tenant_member' || !context.authUserId)
      throw new ForbiddenException({
        code: 'ROADMAP_MEMBER_REQUIRED',
        message: 'The roadmap is only for people logged in to the dashboard',
      });
    if (!context.activeTenantId)
      throw new ForbiddenException({
        code: 'ROADMAP_WORKSPACE_REQUIRED',
        message: 'Choose a workspace to use the roadmap',
      });
    return { authUserId: context.authUserId, tenantId: context.activeTenantId };
  }

  @Get()
  async list(
    @Req() req: RequestWithAuthContext,
  ): Promise<
    DataEnvelope<{ items: MemberRoadmapItem[]; mySuggestions: MySuggestion[] }>
  > {
    const { authUserId } = this.member(req);
    return data(await this.roadmap.board(authUserId));
  }

  @Put('items/:id/like')
  async like(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Req() req: RequestWithAuthContext,
  ): Promise<DataEnvelope<{ likes: number; likedByMe: true }>> {
    const { authUserId, tenantId } = this.member(req);
    return data(await this.roadmap.like(id, authUserId, tenantId));
  }

  @Delete('items/:id/like')
  async unlike(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Req() req: RequestWithAuthContext,
  ): Promise<DataEnvelope<{ likes: number; likedByMe: false }>> {
    const { authUserId } = this.member(req);
    return data(await this.roadmap.unlike(id, authUserId));
  }

  @Post('suggestions')
  @HttpCode(201)
  async suggest(
    @Body() body: CreateRoadmapSuggestionDto,
    @Req() req: RequestWithAuthContext,
  ): Promise<DataEnvelope<MySuggestion>> {
    const { authUserId, tenantId } = this.member(req);
    return data(await this.roadmap.suggest(authUserId, tenantId, body));
  }
}
