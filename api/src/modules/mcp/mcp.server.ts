import type { AuthContext } from '../auth/auth-context';
import { TOOL_ANNOTATIONS } from './tool-annotations';
import {
  expectedErrorMessage,
  reportUnexpectedError,
} from './tools/tool-error';
import { toMcpFieldNames } from './tools/tool-input-errors';

/** MCP tool annotations: hints for the client, never a security boundary. */
export interface ToolAnnotations {
  title: string;
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
  openWorldHint: boolean;
}

export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: ToolAnnotations;
}

// MCP JSON-RPC request types
export interface McpRequest {
  jsonrpc: '2.0';
  /** Absent on notifications, which never get a response. */
  id?: number | string;
  method: string;
  params?: Record<string, unknown>;
}

export interface McpResponse {
  jsonrpc: '2.0';
  id: number | string | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

/** Protocol revisions this server speaks, newest first. */
export const MCP_SUPPORTED_PROTOCOL_VERSIONS = [
  '2025-06-18',
  '2025-03-26',
  '2024-11-05',
] as const;

export const MCP_SERVER_INFO = {
  name: 'corvo-nfse',
  version: '1.0.0',
} as const;

/** Picks the client's protocol version when supported, otherwise our newest. */
export function negotiateProtocolVersion(requested: unknown): string {
  return (
    MCP_SUPPORTED_PROTOCOL_VERSIONS.find((v) => v === requested) ??
    MCP_SUPPORTED_PROTOCOL_VERSIONS[0]
  );
}

function isJsonRpcRequest(value: unknown): value is McpRequest {
  if (typeof value !== 'object' || value === null) return false;
  const message = value as Partial<McpRequest>;
  return message.jsonrpc === '2.0' && typeof message.method === 'string';
}

export type McpContent =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string };

/** Return this from a tool handler to send text and/or image content as is. */
export class McpToolResult {
  constructor(readonly content: McpContent[]) {}
}

/**
 * Text sent to the agent on `initialize`: the order of the tools for a new
 * account. Self-hosted has no billing, so the purchase steps are left out.
 */
export function mcpInstructions(
  selfHosted: boolean,
  referrals = false,
): string {
  const lines = [
    'Corvo issues Brazilian NFS-e invoices. The person already signed in through OAuth. Follow this route:',
    '1. cnpj_lookup: fetch the public registry data of the CNPJ.',
    '2. company_create: create the issuing company with that data.',
    '3. certificate_upload: send the A1 certificate. Take the password only from your own secret vault and never repeat it in the conversation.',
    '4. company_fiscal_status: repeat until the company is ready to issue.',
    '5. nfse_issue: issue the invoice. In a live connection the first call only returns a preview: see the confirmation rule below.',
    '6. credits_balance: check how many invoices are left.',
  ];
  if (!selfHosted) {
    lines.push(
      '7. credits_purchase: when credits run out, confirm the quantity and the total amount with the person, then show the QR Code and copy-and-paste code or the link. The person always completes the payment.',
      '8. payment_status: repeat until the status is paid, then keep issuing.',
    );
  }
  lines.push(
    `These tools do something big or irreversible, so they need a preview and a confirm: import_emit, nfse_issue_batch, nfse_cancel (also for NF-e and NFC-e), nfse_substitute, nfe_inutilize, customer_delete, certificate_replace, company_create_batch, workspace_settings_update, accountant_package_send${selfHosted ? '' : ' and credits_purchase'}. In a live connection so does everything that issues or changes what will be issued: nfse_issue (NFS-e, NF-e, NFC-e, scheduled and recurring), nfse_repeat, nfe_repeat, nfe_correct, nfse_review (retry and discard), schedule_update, schedule_resume and schedule_cancel; and also certificate_upload when it replaces the certificate a company already has, and nfse_email_resend to an address other than the one on the note. In a test connection these run directly. schedule_pause, the first certificate of a company and a resend to the address of the note always run directly. The first call changes nothing and returns a preview and a confirmation_token: show the preview to the person, and only after they agree call again with exactly the same arguments plus confirm: true and that confirmation_token. The token works once, for 10 minutes; if anything differs, including what the preview shows (data, a company default, the date), you get a new preview, which the person has to see again. Never send confirm: true without the person's answer. If a confirmed call did not answer, repeat it as it was (same token) to get its result. An answer with status in_progress or result_unknown means it is not known whether it happened: check with nfse_list or nfse_get before asking for a new preview.`,
    'Office mode is for accounting offices that issue NFS-e for many client companies with one procurator certificate. It is off by default: an administrator turns it on with workspace_settings_update (PROXY_MODE_UNAVAILABLE means the operator has not released it). Then certificate_upload without tax_id sends the procurator certificate, certificate_list shows it, company_create_batch registers many companies, company_create and company_update take its certificate_id, and company_list filters by proxy_status (ok, problem or unknown; a refusal text is in proxy_error). A note refused with NFSE_PROXY_NOT_AUTHORIZED has no procuration at the Receita for that company: fix the procuration there, or point the company to its own certificate. It only issues NFS-e: NF-e and NFC-e need the own certificate of each company.',
    'If an invoice is in manual_review, explain it to the person and suggest nfse_review with retry; use discard only after the person explicitly confirms. In a live connection both need the preview and confirm above.',
    'NF-e (goods, model 55) and NFC-e (sale to the consumer, model 65) are available to every account. They work in test (homologação) and in production. If the installation switched production off (NFE_PRODUCTION_ENABLED, off by default only on self-hosted installs), live emission answers 422 NFE_PRODUCTION_DISABLED. The shared tools take type "nfe" or "nfce" (nfse_issue, nfse_list, nfse_get, nfse_cancel, nfse_review, nfse_get_download_url, nfse_download_pdf; type "all" in nfse_list). Before the first note run nfe_settings_get with check_sefaz=true (its `readiness` asks the SEFAZ whether the company has an enabled state registration; a service-only company has none and cannot issue NF-e/NFC-e), fill the company with nfe_settings_update (the IE can be left out: the one found at the SEFAZ is used), always run nfe_validate (with type "nfe" or "nfce") before nfse_issue (its `warnings` say when the last SEFAZ check found the company may not be able to issue; they do not block the validation), for a sale made on a marketplace use nfe_marketplace_list to get the intermediary cnpj and store_id, use nfe_repeat to issue a new NF-e or NFC-e copying a previous one (nfse_email_resend also takes type), and use nfe_correct (NF-e only: the NFC-e has no correction letter), nfe_number_gaps and nfe_inutilize (model 55 or 65) for the rest. A NFC-e can be cancelled within 30 minutes of the authorization. Simples Nacional items take tax.csosn 102, 101, 400 or 500. Corvo calculates the CSOSN 101 credit (pCredSN from the company settings or the item; vCredICMSSN) and the approximate taxes vTotTrib from the IBPT table (see nfse_calculate; if the table or the NCM is missing it warns with IBPT_TABLE_UNAVAILABLE or IBPT_NCM_NOT_FOUND and leaves vTotTrib out; a vTotTrib you send wins). The person still informs CFOP, NCM, CSOSN and origin.',
    'If the person asks whether their system got a notice (webhook), use webhook_deliveries_list with the invoice_id; for a failed one, offer webhook_delivery_retry.',
    'Workspaces and team (only when the person granted those permissions): workspace_list, workspace_create, workspace_rename, team_list, team_invite, team_member_role_update, team_member_remove and team_invitation_cancel. This connection stays in one workspace: a new or another workspace needs connecting Corvo again. Every change needs the preview and confirm above, in test connections too: it is real in both.',
    'If a tool says it lacks permission, ask the person to reconnect and tick that option when authorizing.',
  );
  if (!selfHosted)
    lines.push(
      "To suggest a feature for Corvo or vote on one, use roadmap_list, then roadmap_like or roadmap_suggest; suggestions wait for the Corvo team's approval.",
    );
  if (referrals)
    lines.push(
      "Referral program (the person's own, with permission): referral_summary, referral_list, referral_link_create, referral_payout_code and referral_payout_request. Never accept the program terms for the person. A payout needs the code e-mailed to them and then the preview and confirm above, in test connections too.",
    );
  return lines.join('\n');
}

type ToolHandler = (params: unknown, ctx: AuthContext) => Promise<unknown>;

/** A tool that is listed only for the connections this says yes to (the call itself checks again). */
export type ToolVisibility = (ctx: AuthContext) => Promise<boolean>;

export class McpServer {
  private readonly instructions?: string;

  private readonly serverInfo: { name: string; version: string };

  constructor(
    options: {
      instructions?: string;
      serverInfo?: { name: string; version: string };
    } = {},
  ) {
    this.instructions = options.instructions;
    this.serverInfo = options.serverInfo ?? MCP_SERVER_INFO;
  }

  private readonly tools = new Map<
    string,
    {
      definition: ToolDefinition;
      handler: ToolHandler;
      visibleWhen?: ToolVisibility;
    }
  >();

  /**
   * Registers a tool with its full definition (name, description, inputSchema)
   * so `tools/list` can return real metadata instead of placeholders.
   */
  registerTool(
    definition: ToolDefinition,
    handler: ToolHandler,
    options: { visibleWhen?: ToolVisibility } = {},
  ): void {
    this.tools.set(definition.name, {
      definition: {
        ...definition,
        annotations:
          definition.annotations ?? TOOL_ANNOTATIONS[definition.name],
      },
      handler,
      visibleWhen: options.visibleWhen,
    });
  }

  /** Every tool, or only the ones this connection may see when `ctx` is given. */
  async getToolDefinitions(ctx?: AuthContext): Promise<ToolDefinition[]> {
    const listed: ToolDefinition[] = [];
    for (const { definition, visibleWhen } of this.tools.values()) {
      if (ctx && visibleWhen && !(await visibleWhen(ctx))) continue;
      listed.push({
        name: definition.name,
        description: definition.description,
        inputSchema: definition.inputSchema,
        ...(definition.annotations
          ? { annotations: definition.annotations }
          : {}),
      });
    }
    return listed;
  }

  /**
   * Handles one JSON-RPC message. Returns `null` for notifications (no `id`),
   * which per the spec must not be answered.
   */
  async handleRequest(
    request: McpRequest,
    authContext: AuthContext,
  ): Promise<McpResponse | null> {
    if (!isJsonRpcRequest(request)) {
      return {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32600, message: 'Invalid Request' },
      };
    }
    if (request.id === undefined || request.id === null) return null;
    const id = request.id;
    try {
      return await this.dispatch(request, id, authContext);
    } catch (err) {
      return {
        jsonrpc: '2.0',
        id,
        error: {
          code: -32603,
          message: 'Internal error',
          data: reportUnexpectedError(err, request.method),
        },
      };
    }
  }

  private async dispatch(
    request: McpRequest,
    id: number | string,
    authContext: AuthContext,
  ): Promise<McpResponse> {
    switch (request.method) {
      case 'initialize':
        return {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: negotiateProtocolVersion(
              request.params?.protocolVersion,
            ),
            capabilities: { tools: {} },
            serverInfo: { ...this.serverInfo },
            ...(this.instructions ? { instructions: this.instructions } : {}),
          },
        };
      case 'tools/list':
        return {
          jsonrpc: '2.0',
          id,
          result: { tools: await this.getToolDefinitions(authContext) },
        };
      case 'tools/call':
        return this.handleToolCall(request, authContext);
      case 'ping':
        return { jsonrpc: '2.0', id, result: {} };
      default:
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32601, message: 'Method not found' },
        };
    }
  }

  private async handleToolCall(
    request: McpRequest,
    ctx: AuthContext,
  ): Promise<McpResponse> {
    const id = request.id as number | string;
    const { name, arguments: args } = request.params as {
      name: string;
      arguments?: unknown;
    };
    const tool = this.tools.get(name);
    if (!tool) {
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Tool '${name}' not found` },
      };
    }
    try {
      const result = await tool.handler(args ?? {}, ctx);
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content:
            result instanceof McpToolResult
              ? result.content
              : [{ type: 'text', text: JSON.stringify(result) }],
        },
      };
    } catch (err) {
      // MCP reports tool failures as a normal result with isError so the agent can read and react to them.
      const expected = expectedErrorMessage(err);
      const message =
        expected === undefined
          ? reportUnexpectedError(err, name)
          : toMcpFieldNames(expected);
      return {
        jsonrpc: '2.0',
        id,
        result: { isError: true, content: [{ type: 'text', text: message }] },
      };
    }
  }
}
