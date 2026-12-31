import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApiKeyEndpoint } from '@/modules/auth/api-key-endpoint.decorator';
import type { RequestWithAuthContext } from '@/modules/auth/auth-context';
import type { Request } from 'express';
import { RequirePermission } from '@/modules/auth/require-permission.decorator';
import { ConnectionService } from '../application/connection.service';
import type { EventOutcome } from '../application/event-handler';
import { OperationService } from '../application/operation.service';
import { customerRefsOf } from '../domain/customer-memory';
import { ConnectorRegistry } from '../domain/connector-registry';
import type { ConnectorManifest } from '../domain/connector';
import type { IntegrationConnection } from '../domain/integration-connection';
import {
  IIntegrationEventRepository,
  type IntegrationEventSummary,
} from '../domain/integration-event.repository';
import {
  asksForScheduledInvoice,
  type IntegrationOperation,
} from '../domain/integration-operation';
import {
  InvoiceCancellationPort,
  type ScheduledInvoiceState,
} from '../domain/invoice-cancellation.port';
import {
  MAX_ISSUE_AFTER_DAYS,
  type IntegrationRule,
} from '../domain/integration-rule';
import {
  CompleteCustomerDto,
  ConnectionSettingsDto,
  CreateConnectionDto,
  ProductLinksDto,
  IgnoreOperationDto,
  ResolveOperationDto,
  PutRulesDto,
  RuleDto,
  UpdateCredentialsDto,
} from './integrations.dto';

const tenantOf = (req: RequestWithAuthContext) =>
  req.authContext!.activeTenantId;

/** An API key is bound to one environment (test or live); dashboard sessions are not. */
const keyEnvironmentOf = (req: RequestWithAuthContext) =>
  req.authContext!.apiKeyEnvironment;

@ApiTags('integrations')
@Controller('integrations')
export class IntegrationsController {
  constructor(
    private readonly registry: ConnectorRegistry,
    private readonly connections: ConnectionService,
    private readonly operationService: OperationService,
    private readonly eventRepo: IIntegrationEventRepository,
    private readonly config: ConfigService,
    private readonly cancellation: InvoiceCancellationPort,
  ) {}

  @Get('providers')
  @ApiKeyEndpoint()
  @RequirePermission('integrations.view')
  @ApiOperation({ summary: 'List the payment platforms Corvo can connect to' })
  providers(): ConnectorManifest[] {
    const manifests = this.registry.manifests();
    // Off, the answer is the one of an installation that never had the product invoice.
    return this.connections.productInvoiceEnabled
      ? manifests.map((m) => ({ ...m, noteTypes: m.noteTypes ?? ['nfse'] }))
      : manifests.map(({ noteTypes: _noteTypes, ...manifest }) => manifest);
  }

  @Post('connections')
  @ApiKeyEndpoint()
  @RequirePermission('integrations.manage')
  @ApiOperation({ summary: 'Create a connection' })
  async create(
    @Req() req: RequestWithAuthContext,
    @Body() body: CreateConnectionDto,
  ) {
    const keyEnvironment = keyEnvironmentOf(req);
    if (
      keyEnvironment &&
      body.environment &&
      body.environment !== keyEnvironment
    )
      throw new BadRequestException({
        code: 'INTEGRATION_ENVIRONMENT_INVALID',
        message: `This API key can only create ${keyEnvironment} connections`,
      });
    const environment = keyEnvironment ?? body.environment;
    if (!environment)
      throw new BadRequestException({
        code: 'ENVIRONMENT_INVALID',
        message: 'environment must be test or live',
      });
    const connection = await this.connections.create(tenantOf(req), {
      ...body,
      environment,
      activeFrom: body.activeFrom ? new Date(body.activeFrom) : undefined,
    });
    // Secrets that belong in the URL (e.g. AbacatePay's webhookSecret) are shown only here.
    const { credentials } = this.connections.toView(connection);
    const shown = this.registry
      .get(connection.provider)
      .manifest.credentialFields.filter(
        (field) =>
          (field.inWebhookUrl || field.revealOnce) && credentials[field.key],
      );
    const secrets = Object.fromEntries(
      shown.map((field) => [field.key, credentials[field.key]]),
    );
    const query = shown
      .filter((field) => field.inWebhookUrl)
      .map(
        (field) => `${field.key}=${encodeURIComponent(credentials[field.key])}`,
      )
      .join('&');
    const presented = this.present(connection, req);
    return {
      ...presented,
      webhookUrl: query
        ? `${presented.webhookUrl}?${query}`
        : presented.webhookUrl,
      secrets,
    };
  }

  @Get('connections')
  @ApiKeyEndpoint()
  @RequirePermission('integrations.view')
  @ApiOperation({ summary: 'List connections' })
  async list(@Req() req: RequestWithAuthContext) {
    const keyEnvironment = keyEnvironmentOf(req);
    return (await this.connections.list(tenantOf(req)))
      .filter((c) => !keyEnvironment || c.environment === keyEnvironment)
      .map((c) => this.present(c, req));
  }

  @Get('connections/:id')
  @ApiKeyEndpoint()
  @RequirePermission('integrations.view')
  @ApiOperation({ summary: 'Get a connection' })
  async get(
    @Req() req: RequestWithAuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.present(await this.visibleConnection(req, id), req);
  }

  @Post('connections/:id/validate')
  @HttpCode(200)
  @ApiKeyEndpoint()
  @RequirePermission('integrations.manage')
  @ApiOperation({
    summary: 'Check the credentials and identify the external account',
  })
  async validate(
    @Req() req: RequestWithAuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    await this.visibleConnection(req, id);
    return this.present(
      await this.connections.validate(tenantOf(req), id),
      req,
    );
  }

  @Put('connections/:id/credentials')
  @ApiKeyEndpoint()
  @RequirePermission('integrations.manage')
  @ApiOperation({
    summary: 'Replace credentials (for example a rotated API key)',
  })
  async updateCredentials(
    @Req() req: RequestWithAuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: UpdateCredentialsDto,
  ) {
    await this.visibleConnection(req, id);
    return this.present(
      await this.connections.updateCredentials(
        tenantOf(req),
        id,
        body.credentials,
      ),
      req,
    );
  }

  @Post('connections/:id/activate')
  @HttpCode(200)
  @ApiKeyEndpoint()
  @RequirePermission('integrations.manage')
  @ApiOperation({ summary: 'Start issuing invoices automatically' })
  async activate(
    @Req() req: RequestWithAuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    await this.visibleConnection(req, id);
    return this.present(
      await this.connections.activate(tenantOf(req), id),
      req,
    );
  }

  @Post('connections/:id/pause')
  @HttpCode(200)
  @ApiKeyEndpoint()
  @RequirePermission('integrations.manage')
  @ApiOperation({ summary: 'Stop issuing; events are still recorded' })
  async pause(
    @Req() req: RequestWithAuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    await this.visibleConnection(req, id);
    return this.present(await this.connections.pause(tenantOf(req), id), req);
  }

  @Post('connections/:id/disconnect')
  @HttpCode(200)
  @ApiKeyEndpoint()
  @RequirePermission('integrations.manage')
  @ApiOperation({ summary: 'Disconnect for good' })
  async disconnect(
    @Req() req: RequestWithAuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    await this.visibleConnection(req, id);
    return this.present(
      await this.connections.disconnect(tenantOf(req), id),
      req,
    );
  }

  @Patch('connections/:id')
  @ApiKeyEndpoint()
  @RequirePermission('integrations.manage')
  @ApiOperation({
    summary:
      'Choose the kind of note of the next sales (service or product) and the marketplace',
  })
  async settings(
    @Req() req: RequestWithAuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: ConnectionSettingsDto,
  ) {
    await this.visibleConnection(req, id);
    return this.present(
      await this.connections.updateSettings(tenantOf(req), id, body),
      req,
    );
  }

  @Get('connections/:id/products')
  @ApiKeyEndpoint()
  @RequirePermission('integrations.view')
  @ApiOperation({
    summary:
      'Products seen on the sales of a connection, with the saved product of each',
  })
  async products(
    @Req() req: RequestWithAuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    await this.visibleConnection(req, id);
    return this.connections.soldProducts(tenantOf(req), id);
  }

  @Put('connections/:id/products')
  @ApiKeyEndpoint()
  @RequirePermission('integrations.manage')
  @ApiOperation({
    summary: 'Link products of the platform to saved products',
  })
  async linkProducts(
    @Req() req: RequestWithAuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: ProductLinksDto,
  ) {
    await this.visibleConnection(req, id);
    return this.connections.linkProducts(tenantOf(req), id, body.links);
  }

  @Get('connections/:id/rules')
  @ApiKeyEndpoint()
  @RequirePermission('integrations.view')
  @ApiOperation({ summary: 'List the rules of a connection' })
  async rules(
    @Req() req: RequestWithAuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    await this.visibleConnection(req, id);
    return (await this.connections.listRules(tenantOf(req), id)).map(
      presentRule,
    );
  }

  @Put('connections/:id/rules')
  @ApiKeyEndpoint()
  @RequirePermission('integrations.manage')
  @ApiOperation({ summary: 'Replace the rules of a connection' })
  async putRules(
    @Req() req: RequestWithAuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: PutRulesDto,
  ) {
    await this.visibleConnection(req, id);
    this.assertWithinScheduleLimit(body.rules);
    const saved = await this.connections.replaceRules(
      tenantOf(req),
      id,
      body.rules.map((rule) => ({
        externalProductId: rule.externalProductId ?? null,
        service: rule.service as unknown as Record<string, unknown>,
        sendEmail: rule.sendEmail,
        allowAnonymousCustomer: rule.allowAnonymousCustomer ?? false,
        cancelOnRefund: rule.cancelOnRefund ?? false,
        issueAfterDays: rule.issueAfterDays ?? 0,
      })),
    );
    return saved.map(presentRule);
  }

  @Get('connections/:id/events')
  @ApiKeyEndpoint()
  @RequirePermission('integrations.view')
  @ApiOperation({ summary: 'Recent events received for a connection' })
  async events(
    @Req() req: RequestWithAuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query('limit', new ParseIntPipe({ optional: true })) limit?: number,
  ): Promise<IntegrationEventSummary[]> {
    await this.visibleConnection(req, id);
    return this.eventRepo.listByConnection(
      id,
      tenantOf(req),
      clampLimit(limit),
    );
  }

  @Get('connections/:id/operations')
  @ApiKeyEndpoint()
  @RequirePermission('integrations.view')
  @ApiOperation({
    summary: 'Recent operations (sales) and their invoice status',
  })
  async operations(
    @Req() req: RequestWithAuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query('limit', new ParseIntPipe({ optional: true })) limit?: number,
  ) {
    await this.visibleConnection(req, id);
    const rows = await this.operationService.list(
      tenantOf(req),
      id,
      clampLimit(limit),
    );
    return this.presentOperations(tenantOf(req), rows);
  }

  @Get('operations')
  @ApiKeyEndpoint()
  @RequirePermission('integrations.view')
  @ApiOperation({
    summary: 'Sales of all connections that wait for you to complete them',
  })
  async pendingOperations(
    @Req() req: RequestWithAuthContext,
    @Query('environment') environment?: string,
    @Query('limit', new ParseIntPipe({ optional: true })) limit?: number,
  ) {
    const wanted = environment === 'test' ? 'test' : 'live';
    const env = keyEnvironmentOf(req) ?? wanted;
    const rows = await this.operationService.listNeedingAttention(
      tenantOf(req),
      env,
      clampLimit(limit),
    );
    return this.presentOperations(tenantOf(req), rows);
  }

  @Get('operations/:id')
  @ApiKeyEndpoint()
  @RequirePermission('integrations.view')
  @ApiOperation({
    summary: 'One sale, with the service its invoice would describe',
  })
  async operation(
    @Req() req: RequestWithAuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    const { operation, service, lastError, sendEmail, product } =
      await this.operationService.detail(
        tenantOf(req),
        id,
        keyEnvironmentOf(req),
      );
    const [presented] = await this.presentOperations(tenantOf(req), [
      operation,
    ]);
    return {
      ...presented,
      service,
      lastError,
      sendEmail,
      ...(product ? { product } : {}),
      // Whether confirming the customer here also covers the next charges of the same subscription.
      remembersCustomer: this.remembersCustomer(operation),
    };
  }

  @Post('operations/:id/resolve')
  @HttpCode(200)
  @ApiKeyEndpoint()
  @RequirePermission('integrations.manage')
  @ApiOperation({
    summary:
      'Complete the data of a sale (customer, service) and issue its invoice',
  })
  async resolve(
    @Req() req: RequestWithAuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: ResolveOperationDto,
  ) {
    const { outcome, operation } = await this.operationService.resolve(
      tenantOf(req),
      id,
      body,
      keyEnvironmentOf(req),
    );
    return {
      outcome,
      operation: (await this.presentOperations(tenantOf(req), [operation]))[0],
    };
  }

  @Post('operations/:id/ignore')
  @HttpCode(200)
  @ApiKeyEndpoint()
  @RequirePermission('integrations.manage')
  @ApiOperation({ summary: 'Mark a sale as one that needs no invoice' })
  async ignore(
    @Req() req: RequestWithAuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: IgnoreOperationDto,
  ) {
    const [presented] = await this.presentOperations(tenantOf(req), [
      await this.operationService.ignore(
        tenantOf(req),
        id,
        body.reason,
        keyEnvironmentOf(req),
      ),
    ]);
    return presented;
  }

  @Patch('operations/:id/customer')
  @ApiKeyEndpoint()
  @RequirePermission('integrations.manage')
  @ApiOperation({
    summary: 'Fill in the customer of an operation waiting for it',
  })
  async completeCustomer(
    @Req() req: RequestWithAuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: CompleteCustomerDto,
  ) {
    const [presented] = await this.presentOperations(tenantOf(req), [
      await this.operationService.completeCustomer(
        tenantOf(req),
        id,
        body,
        keyEnvironmentOf(req),
      ),
    ]);
    return presented;
  }

  @Post('operations/:id/retry')
  @HttpCode(200)
  @ApiKeyEndpoint()
  @RequirePermission('integrations.manage')
  @ApiOperation({ summary: 'Try to issue the invoice of an operation again' })
  retry(
    @Req() req: RequestWithAuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<EventOutcome> {
    return this.operationService.retry(
      tenantOf(req),
      id,
      keyEnvironmentOf(req),
    );
  }

  /** A delay the installation cannot schedule would only fail later, at the sale. */
  private assertWithinScheduleLimit(rules: RuleDto[]): void {
    const limit =
      this.config.get<{ scheduleMaxDays?: number }>('outbox')
        ?.scheduleMaxDays ?? MAX_ISSUE_AFTER_DAYS;
    if (rules.some((rule) => (rule.issueAfterDays ?? 0) > limit))
      throw new UnprocessableEntityException({
        code: 'INTEGRATION_ISSUE_DELAY_TOO_LONG',
        message: `This installation schedules invoices at most ${limit} days ahead`,
      });
  }

  /** What a sale with a scheduled invoice shows depends on the invoice, not only on the sale. */
  private async presentOperations(
    tenantId: string,
    operations: IntegrationOperation[],
  ) {
    const scheduled = operations.filter(
      (op) => op.invoiceId && asksForScheduledInvoice(op),
    );
    const states = new Map<string, ScheduledInvoiceState>();
    for (const environment of ['test', 'live'] as const) {
      const ids = scheduled
        .filter((op) => op.environment === environment)
        .map((op) => op.invoiceId!);
      if (ids.length === 0) continue;
      for (const [id, state] of await this.cancellation.scheduledStates(
        tenantId,
        environment,
        ids,
      ))
        states.set(id, state);
    }
    return operations.map((op) =>
      presentOperation(op, states.get(op.invoiceId ?? '')),
    );
  }

  private remembersCustomer(operation: IntegrationOperation): boolean {
    const kinds = this.registry.has(operation.provider)
      ? this.registry.get(operation.provider).customerRefs
      : undefined;
    return customerRefsOf(operation.snapshot.externalRefs, kinds).length > 0;
  }

  /** The connection, or 404 when an API key of the other environment asks for it. */
  private async visibleConnection(
    req: RequestWithAuthContext,
    id: string,
  ): Promise<IntegrationConnection> {
    const connection = await this.connections.get(tenantOf(req), id);
    const keyEnvironment = keyEnvironmentOf(req);
    if (keyEnvironment && connection.environment !== keyEnvironment)
      throw new NotFoundException({
        code: 'CONNECTION_NOT_FOUND',
        message: 'Connection not found',
      });
    return connection;
  }

  private present(
    connection: IntegrationConnection,
    req: RequestWithAuthContext,
  ) {
    const app = this.config.get<{ publicApiUrl?: string; apiPrefix?: string }>(
      'app',
    );
    const prefix = app?.apiPrefix ?? 'v1';
    const http = req as Partial<Pick<Request, 'protocol' | 'get'>>;
    // Platforms need a full address, so without PUBLIC_API_URL use the one this request came in on.
    const origin = app?.publicApiUrl
      ? new URL(app.publicApiUrl).origin
      : `${http.protocol ?? 'http'}://${http.get?.('host') ?? 'localhost'}`;
    return {
      id: connection.id,
      provider: connection.provider,
      environment: connection.environment,
      companyId: connection.companyId,
      state: connection.state,
      externalAccountId: connection.externalAccountId,
      activeFrom: connection.activeFrom,
      ...(this.connections.productInvoiceEnabled
        ? {
            noteType: connection.noteType ?? 'nfse',
            marketplaceId: connection.nfeMarketplaceId ?? null,
          }
        : {}),
      webhookUrl: `${origin}/${prefix}/integrations/inbound/${connection.publicId}`,
      createdAt: connection.createdAt,
    };
  }
}

const clampLimit = (limit?: number) => Math.min(Math.max(limit ?? 50, 1), 100);

const presentRule = (rule: IntegrationRule) => ({
  id: rule.id,
  externalProductId: rule.externalProductId,
  service: rule.service,
  sendEmail: rule.sendEmail,
  allowAnonymousCustomer: rule.allowAnonymousCustomer,
  cancelOnRefund: rule.cancelOnRefund,
  issueAfterDays: rule.issueAfterDays,
});

const presentOperation = (
  op: IntegrationOperation,
  note?: ScheduledInvoiceState,
) => ({
  id: op.id,
  connectionId: op.connectionId,
  provider: op.provider,
  environment: op.environment,
  operationKey: op.operationKey,
  commercialState: op.commercialState,
  fiscalStatus: op.fiscalStatus,
  blockReason: op.blockReason,
  amountCents: op.snapshot.amountCents,
  currency: op.snapshot.currency,
  customer: op.snapshot.customer,
  paidAt: op.snapshot.paidAt,
  invoiceId: op.invoiceId,
  /** When the scheduled invoice goes out, while it still waits. */
  invoiceScheduledFor: note?.waitingUntil ?? null,
  /** The scheduled invoice was cancelled before it went out. */
  invoiceNotIssued: note?.notIssued ?? false,
  ...(op.noteType === 'nfe'
    ? {
        noteType: op.noteType,
        items: op.snapshot.items.map((item) => ({
          description: item.description,
          quantity: item.soldQuantity ?? item.quantity,
        })),
      }
    : {}),
  createdAt: op.createdAt,
  updatedAt: op.updatedAt,
});
