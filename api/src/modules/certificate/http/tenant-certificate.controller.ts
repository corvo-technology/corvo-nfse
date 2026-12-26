import { Throttle } from '@nestjs/throttler';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApiCursorResponse } from '@/infra/openapi/swagger';
import { CursorQuery } from '@/shared/http/pagination';
import { data } from '@/shared/http/response';
import {
  ExecutionEnvironmentGuard,
  executionEnvironment,
} from '@/modules/auth/execution-environment.guard';
import { RequirePermission } from '@/modules/auth/require-permission.decorator';
import { ApiKeyEndpoint } from '@/modules/auth/api-key-endpoint.decorator';
import type { RequestWithAuthContext } from '@/modules/auth/auth-context';
import {
  CertificateService,
  type ProxyCertificateView,
} from '../application/certificate.service';
import {
  ProxyCertificateResponseDto,
  UploadCertificateDto,
} from './certificate.dto';

interface UploadedFileDto {
  buffer: Buffer;
  originalname: string;
  mimetype: string;
  size: number;
}

function requireFile(
  file: UploadedFileDto | undefined,
  body: UploadCertificateDto,
) {
  if (!file) {
    throw new BadRequestException({
      code: 'CERTIFICATE_FILE_REQUIRED',
      message: 'Certificate file is required',
    });
  }
  if (!body.password) {
    throw new BadRequestException({
      code: 'CERTIFICATE_PASSWORD_REQUIRED',
      message: 'Certificate password is required',
    });
  }
  return { buffer: file.buffer, password: body.password };
}

function toResponse(view: ProxyCertificateView): ProxyCertificateResponseDto {
  return { ...view };
}

/** The office (proxy) certificates of the tenant: shared by several companies. All of it needs the office mode on. */
@UseGuards(ExecutionEnvironmentGuard)
@ApiTags('certificates')
@Controller('certificates')
export class TenantCertificateController {
  constructor(private readonly certService: CertificateService) {}

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiKeyEndpoint()
  @RequirePermission('nfse.certificates.manage')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: 50 * 1024 } }), // 50KB
  )
  @ApiOperation({ summary: 'Upload an office (proxy) certificate' })
  async upload(
    @Req() req: RequestWithAuthContext,
    @UploadedFile() file: UploadedFileDto,
    @Body() body: UploadCertificateDto,
  ) {
    const { buffer, password } = requireFile(file, body);
    const view = await this.certService.uploadProxy(
      req.authContext!.activeTenantId,
      executionEnvironment(req.authContext!),
      buffer,
      password,
    );
    return data(toResponse(view));
  }

  @Get()
  @ApiKeyEndpoint()
  @RequirePermission('nfse.certificates.view')
  @ApiOperation({ summary: 'List the office (proxy) certificates' })
  @ApiCursorResponse()
  async list(
    @Req() req: RequestWithAuthContext,
    @Query() options: CursorQuery,
  ) {
    const page = await this.certService.listProxy(
      req.authContext!.activeTenantId,
      executionEnvironment(req.authContext!),
      options,
    );
    return page.map(toResponse);
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post(':id/replace')
  @HttpCode(HttpStatus.OK)
  @ApiKeyEndpoint()
  @RequirePermission('nfse.certificates.manage')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: 50 * 1024 } }), // 50KB
  )
  @ApiOperation({
    summary: 'Replace an office certificate',
    description:
      'Every company that issues with the old certificate moves to the new one, in one step.',
  })
  async replace(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Req() req: RequestWithAuthContext,
    @UploadedFile() file: UploadedFileDto,
    @Body() body: UploadCertificateDto,
  ) {
    const { buffer, password } = requireFile(file, body);
    const result = await this.certService.replaceProxy(
      id,
      req.authContext!.activeTenantId,
      executionEnvironment(req.authContext!),
      buffer,
      password,
    );
    return data({
      ...toResponse(result.certificate),
      movedCompanies: result.movedCompanies,
      holderChanged: result.holderChanged,
    });
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiKeyEndpoint()
  @RequirePermission('nfse.certificates.manage')
  @ApiOperation({
    summary: 'Remove an office certificate',
    description:
      'Refused with CERTIFICATE_IN_USE while any company still issues with it.',
  })
  async remove(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Req() req: RequestWithAuthContext,
  ) {
    await this.certService.removeProxy(
      id,
      req.authContext!.activeTenantId,
      executionEnvironment(req.authContext!),
    );
  }
}
