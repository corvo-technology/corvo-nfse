import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsNumber, IsOptional, Max, Min } from 'class-validator';
import { ApiKeyEndpoint } from '@/modules/auth/api-key-endpoint.decorator';
import type { RequestWithAuthContext } from '@/modules/auth/auth-context';
import {
  ExecutionEnvironmentGuard,
  executionEnvironment,
} from '@/modules/auth/execution-environment.guard';
import { RequirePermission } from '@/modules/auth/require-permission.decorator';
import { data } from '@/shared/http/response';
import { MeiLimitService } from '../application/mei-limit.service';

export class MeiLimitQuery {
  @ApiPropertyOptional({
    example: 2026,
    description:
      'Calendar year (America/Sao_Paulo). The current year by default.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(2000)
  @Max(2100)
  year?: number;
}

export class SetMeiManualRevenueDto {
  @ApiProperty({ example: 2026 })
  @IsInt()
  @Min(2000)
  @Max(2100)
  year!: number;

  @ApiProperty({
    example: 12500.5,
    description: 'Reais billed outside Corvo in the year (0 clears it).',
  })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(1_000_000_000)
  amount!: number;
}

@UseGuards(ExecutionEnvironmentGuard)
@ApiTags('companies')
@Controller('companies/:id/mei-limit')
export class MeiLimitController {
  constructor(private readonly limits: MeiLimitService) {}

  @Get()
  @ApiKeyEndpoint()
  @RequirePermission('nfse.companies.view')
  @ApiOperation({ summary: 'Yearly revenue limit of a MEI company' })
  async get(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query() query: MeiLimitQuery,
    @Req() req: RequestWithAuthContext,
  ) {
    const auth = req.authContext!;
    return data(
      await this.limits.status(
        auth.activeTenantId,
        executionEnvironment(auth),
        id,
        // The query string arrives as text.
        query.year === undefined ? undefined : Number(query.year),
      ),
    );
  }

  @Put('manual-revenue')
  @ApiKeyEndpoint()
  @RequirePermission('nfse.companies.manage')
  @ApiOperation({ summary: 'Set the revenue billed outside Corvo in a year' })
  async setManualRevenue(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: SetMeiManualRevenueDto,
    @Req() req: RequestWithAuthContext,
  ) {
    const auth = req.authContext!;
    return data(
      await this.limits.setManualRevenue(
        auth.activeTenantId,
        executionEnvironment(auth),
        id,
        dto.year,
        dto.amount,
      ),
    );
  }
}
