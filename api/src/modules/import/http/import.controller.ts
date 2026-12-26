import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { Readable } from 'node:stream';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { RequestWithAuthContext } from '@/modules/auth/auth-context';
import {
  ExecutionEnvironmentGuard,
  executionEnvironment,
} from '@/modules/auth/execution-environment.guard';
import { ApiKeyEndpoint } from '@/modules/auth/api-key-endpoint.decorator';
import { RequirePermission } from '@/modules/auth/require-permission.decorator';
import { CursorPage } from '@/shared/http/pagination';
import { data } from '@/shared/http/response';
import { ImportIntakeService } from '../application/import-intake.service';
import { ImportEmitService } from '../application/import-emit.service';
import {
  ImportReviewService,
  TEMPLATE_CSV,
} from '../application/import-review.service';
import { DEFAULT_ROWS_PAGE } from '../domain/import';
import { MAX_IMPORT_BYTES } from '../domain/import';
import { ImportFileInvalidError } from '../domain/import-error';
import {
  ListImportRowsQuery,
  EmitImportDto,
  ListImportsQuery,
  StartImportDto,
  UpdateImportRowDto,
  type UploadedImportFile,
} from './import.dto';
import {
  toImportResponse,
  toRowResponse,
  toStartResponse,
} from './import.response';
import { MapUploadLimitInterceptor } from './map-upload-limit.interceptor';

@ApiTags('imports')
@UseGuards(ExecutionEnvironmentGuard)
@Controller('imports')
export class ImportController {
  constructor(
    private readonly intake: ImportIntakeService,
    private readonly review: ImportReviewService,
    private readonly emitter: ImportEmitService,
  ) {}

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post()
  @HttpCode(202)
  @ApiKeyEndpoint()
  @RequirePermission('nfse.invoices.issue')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    MapUploadLimitInterceptor,
    FileInterceptor('file', { limits: { fileSize: MAX_IMPORT_BYTES } }),
  )
  @ApiOperation({
    summary: 'Import invoices from a CSV or Excel spreadsheet',
    description:
      'Accepts a .csv or .xlsx file (up to 2,000 rows and 10 MB). Reading is asynchronous: follow the import by id until it is `ready`.',
  })
  async start(
    @Req() req: RequestWithAuthContext,
    @UploadedFile() file: UploadedImportFile | undefined,
    @Body() body: StartImportDto,
  ) {
    if (!file) throw new ImportFileInvalidError();
    const auth = req.authContext!;
    return data(
      toStartResponse(
        await this.intake.start({
          tenantId: auth.activeTenantId,
          environment: executionEnvironment(auth),
          userId: auth.authUserId,
          fileName: file.originalname,
          bytes: file.buffer,
          companyId: body.companyId,
        }),
      ),
    );
  }

  @Get()
  @ApiKeyEndpoint()
  @RequirePermission('nfse.invoices.view')
  @ApiOperation({
    summary: 'Recent imports with their counters (newest first, at most 20)',
    description:
      'Lets the user pick an import up again, for example after topping up credits.',
  })
  async list(
    @Query() query: ListImportsQuery,
    @Req() req: RequestWithAuthContext,
  ) {
    const auth = req.authContext!;
    const views = await this.review.list(
      auth.activeTenantId,
      executionEnvironment(auth),
      Number(query.limit ?? 10),
    );
    return data(views.map(toImportResponse));
  }

  @Get('template')
  @ApiKeyEndpoint()
  @RequirePermission('nfse.invoices.view')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="modelo-importacao.csv"')
  @ApiOperation({ summary: 'Download the spreadsheet template' })
  template(): string {
    return TEMPLATE_CSV;
  }

  @Get(':id')
  @ApiKeyEndpoint()
  @RequirePermission('nfse.invoices.view')
  @ApiOperation({ summary: 'Status and counters of an import' })
  async get(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Req() req: RequestWithAuthContext,
  ) {
    const auth = req.authContext!;
    return data(
      toImportResponse(
        await this.review.get(
          auth.activeTenantId,
          executionEnvironment(auth),
          id,
        ),
      ),
    );
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post(':id/emit')
  @HttpCode(202)
  @ApiKeyEndpoint()
  @RequirePermission('nfse.invoices.issue')
  @ApiOperation({
    summary: 'Emit every valid row of the import',
    description:
      'Safe to call twice. After a plan limit stopped the import, call it again once credits are available: only the rows the limit turned away are sent.',
  })
  async emit(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Req() req: RequestWithAuthContext,
    @Body() body?: EmitImportDto,
  ) {
    const auth = req.authContext!;
    return data(
      toImportResponse(
        await this.emitter.emit(
          auth.activeTenantId,
          executionEnvironment(auth),
          id,
          { sendEmail: body?.sendEmail === true },
        ),
      ),
    );
  }

  @Get(':id/rows')
  @ApiKeyEndpoint()
  @RequirePermission('nfse.invoices.view')
  @ApiOperation({
    summary: 'Rows of an import, one page at a time (default 50, at most 200)',
  })
  async rows(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query() query: ListImportRowsQuery,
    @Req() req: RequestWithAuthContext,
  ) {
    const auth = req.authContext!;
    const limit = Number(query.limit ?? DEFAULT_ROWS_PAGE);
    const page = await this.review.listRows(
      auth.activeTenantId,
      executionEnvironment(auth),
      id,
      {
        status: query.status,
        cursor: query.cursor,
        limit,
      },
    );
    return new CursorPage(page.items.map(toRowResponse), {
      limit,
      hasMore: page.nextCursor !== null,
      nextCursor: page.nextCursor,
    });
  }

  @Patch(':id/rows/:line')
  @ApiKeyEndpoint()
  @RequirePermission('nfse.invoices.issue')
  @ApiOperation({
    summary:
      'Correct one row and check it again (only while the import is ready)',
  })
  async updateRow(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('line', ParseIntPipe) line: number,
    @Body() body: UpdateImportRowDto,
    @Req() req: RequestWithAuthContext,
  ) {
    const auth = req.authContext!;
    return data(
      toRowResponse(
        await this.review.updateRow(
          auth.activeTenantId,
          executionEnvironment(auth),
          id,
          line,
          body.item,
        ),
      ),
    );
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiKeyEndpoint()
  @RequirePermission('nfse.invoices.issue')
  @ApiOperation({ summary: 'Discard an import that has not been emitted' })
  async discard(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Req() req: RequestWithAuthContext,
  ): Promise<void> {
    const auth = req.authContext!;
    await this.review.discard(
      auth.activeTenantId,
      executionEnvironment(auth),
      id,
    );
  }

  @Get(':id/errors.csv')
  @ApiKeyEndpoint()
  @RequirePermission('nfse.invoices.view')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="erros-importacao.csv"')
  @ApiOperation({ summary: 'CSV with the rows that need attention, streamed' })
  async errors(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Req() req: RequestWithAuthContext,
  ): Promise<StreamableFile> {
    const auth = req.authContext!;
    // Answer 404 here: once the stream starts, a missing import can only break it.
    await this.review.get(auth.activeTenantId, executionEnvironment(auth), id);
    return new StreamableFile(
      Readable.from(
        this.review.errorsCsv(
          auth.activeTenantId,
          executionEnvironment(auth),
          id,
        ),
      ),
    );
  }
}
