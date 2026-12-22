import 'reflect-metadata';
import type { AuthContext } from '../auth/auth-context';
import {
  MCP_SUPPORTED_PROTOCOL_VERSIONS,
  McpServer,
  McpToolResult,
  mcpInstructions,
  type McpRequest,
} from './mcp.server';
import { McpToolError } from './tools/tool-error';
import { COMPANY_CREATE_TOOL } from './tools/company-create.tool';
import { CERTIFICATE_UPLOAD_TOOL } from './tools/certificate-upload.tool';
import { CREDITS_PURCHASE_TOOL } from './tools/credits-purchase.tool';

const ctx = { tenantId: 'tenant-1' } as AuthContext;

function server(): McpServer {
  const mcp = new McpServer();
  mcp.registerTool(
    { name: 'echo', description: 'Echo', inputSchema: { type: 'object' } },
    (params) => Promise.resolve(params),
  );
  return mcp;
}

const initialize = (protocolVersion?: string): McpRequest => ({
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: {
    protocolVersion,
    capabilities: {},
    clientInfo: { name: 'claude-code', version: '2.1.299' },
  },
});

describe('McpServer', () => {
  describe('initialize', () => {
    it('answers with protocolVersion, capabilities and serverInfo as the spec requires', async () => {
      const response = await server().handleRequest(
        initialize('2025-06-18'),
        ctx,
      );
      expect(response).toEqual({
        jsonrpc: '2.0',
        id: 1,
        result: {
          protocolVersion: '2025-06-18',
          capabilities: { tools: {} },
          serverInfo: { name: 'corvo-nfse', version: '1.0.0' },
        },
      });
    });

    it('does not leak name/version at the top level of the result', async () => {
      const response = await server().handleRequest(initialize(), ctx);
      expect(response?.result).not.toHaveProperty('name');
      expect(response?.result).not.toHaveProperty('version');
    });

    it('echoes any supported protocol version', async () => {
      for (const version of MCP_SUPPORTED_PROTOCOL_VERSIONS) {
        const response = await server().handleRequest(initialize(version), ctx);
        expect(
          (response?.result as { protocolVersion: string }).protocolVersion,
        ).toBe(version);
      }
    });

    it('falls back to the newest version for an unknown one', async () => {
      const response = await server().handleRequest(
        initialize('1999-01-01'),
        ctx,
      );
      expect(
        (response?.result as { protocolVersion: string }).protocolVersion,
      ).toBe(MCP_SUPPORTED_PROTOCOL_VERSIONS[0]);
    });
  });

  describe('notifications', () => {
    it('never answers a notification (no id)', async () => {
      const response = await server().handleRequest(
        { jsonrpc: '2.0', method: 'notifications/initialized' },
        ctx,
      );
      expect(response).toBeNull();
    });

    it('does not answer an unknown notification with an error', async () => {
      const response = await server().handleRequest(
        { jsonrpc: '2.0', method: 'notifications/whatever' },
        ctx,
      );
      expect(response).toBeNull();
    });
  });

  describe('requests', () => {
    it('lists registered tools', async () => {
      const response = await server().handleRequest(
        { jsonrpc: '2.0', id: 'a', method: 'tools/list' },
        ctx,
      );
      expect(response).toMatchObject({
        id: 'a',
        result: { tools: [{ name: 'echo' }] },
      });
    });

    it('answers ping with an empty result', async () => {
      const response = await server().handleRequest(
        { jsonrpc: '2.0', id: 2, method: 'ping' },
        ctx,
      );
      expect(response).toEqual({ jsonrpc: '2.0', id: 2, result: {} });
    });

    it('reports unknown methods as -32601 keeping the request id', async () => {
      const response = await server().handleRequest(
        { jsonrpc: '2.0', id: 3, method: 'resources/list' },
        ctx,
      );
      expect(response).toMatchObject({ id: 3, error: { code: -32601 } });
    });

    it('rejects a malformed message with -32600 and a null id', async () => {
      const response = await server().handleRequest(
        undefined as unknown as McpRequest,
        ctx,
      );
      expect(response).toEqual({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32600, message: 'Invalid Request' },
      });
    });

    it('returns tool failures as isError results', async () => {
      const mcp = new McpServer();
      mcp.registerTool(
        { name: 'boom', description: 'x', inputSchema: {} },
        () => Promise.reject(new McpToolError('nope')),
      );
      const response = await mcp.handleRequest(
        {
          jsonrpc: '2.0',
          id: 4,
          method: 'tools/call',
          params: { name: 'boom' },
        },
        ctx,
      );
      expect(response).toMatchObject({
        id: 4,
        result: { isError: true, content: [{ type: 'text', text: 'nope' }] },
      });
    });
  });

  it('names the foreign trade fields the MCP way in tool errors', async () => {
    const mcp = new McpServer();
    mcp.registerTool({ name: 'boom', description: 'x', inputSchema: {} }, () =>
      Promise.reject(
        new McpToolError(
          'service.foreignTrade: Informe service.foreignTrade com: service.foreignTrade.serviceMode.',
        ),
      ),
    );
    const response = await mcp.handleRequest(
      {
        jsonrpc: '2.0',
        id: 5,
        method: 'tools/call',
        params: { name: 'boom' },
      },
      ctx,
    );
    expect(response).toMatchObject({
      result: {
        isError: true,
        content: [
          {
            type: 'text',
            text: 'foreign_trade: Informe foreign_trade com: foreign_trade.service_mode.',
          },
        ],
      },
    });
  });

  it('passes McpToolResult content through, including images', async () => {
    const mcp = new McpServer();
    const content = [
      { type: 'text' as const, text: 'Scan this' },
      { type: 'image' as const, data: 'QUJD', mimeType: 'image/png' },
    ];
    mcp.registerTool(
      { name: 'rich', description: 'Rich', inputSchema: { type: 'object' } },
      () => Promise.resolve(new McpToolResult(content)),
    );
    const response = await mcp.handleRequest(
      {
        jsonrpc: '2.0',
        id: 7,
        method: 'tools/call',
        params: { name: 'rich', arguments: {} },
      },
      ctx,
    );
    expect(response?.result).toEqual({ content });
  });
  describe('route instructions', () => {
    const route = [
      'cnpj_lookup',
      'company_create',
      'certificate_upload',
      'company_fiscal_status',
      'nfse_issue',
      'credits_balance',
      'credits_purchase',
      'payment_status',
    ];

    async function instructionsFrom(mcp: McpServer): Promise<string> {
      const response = await mcp.handleRequest(initialize('2025-06-18'), ctx);
      return (response?.result as { instructions: string }).instructions;
    }

    it('sends instructions on initialize that follow the agent route in order', async () => {
      const text = await instructionsFrom(
        new McpServer({ instructions: mcpInstructions(false) }),
      );
      const positions = route.map((name) => text.indexOf(name));
      expect(positions.every((p) => p >= 0)).toBe(true);
      expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    });

    it('tells the agent how to handle manual_review', () => {
      const text = mcpInstructions(false);
      expect(text).toContain('manual_review');
      expect(text).toMatch(/nfse_review with retry/);
      expect(text).toMatch(
        /discard only after the person explicitly confirms/i,
      );
      expect(mcpInstructions(true)).toContain('nfse_review');
    });

    it('explains NF-e and NFC-e: the type, the validation and what the NFC-e does not have', () => {
      const text = mcpInstructions(true);
      expect(text).toContain('type "nfe" or "nfce"');
      expect(text).toMatch(/nfe_validate \(with type "nfe" or "nfce"\)/);
      expect(text).toMatch(/NFC-e has no correction letter/);
      expect(text).toMatch(/cancelled within 30 minutes/);
    });

    it('explains the office mode and that NF-e and NFC-e need the own certificate', () => {
      for (const selfHosted of [false, true]) {
        const text = mcpInstructions(selfHosted);
        expect(text).toMatch(/Office mode/);
        expect(text).toMatch(/PROXY_MODE_UNAVAILABLE/);
        expect(text).toMatch(/NFSE_PROXY_NOT_AUTHORIZED/);
        expect(text).toMatch(/proxy_error/);
        expect(text).toMatch(
          /NF-e and NFC-e need the own certificate of each company/,
        );
      }
    });

    it('puts the big office tools in the preview and confirm list', () => {
      const text = mcpInstructions(false);
      const list = /need a preview and a confirm: ([^.]*)\./.exec(text)![1];
      for (const name of [
        'certificate_replace',
        'company_create_batch',
        'workspace_settings_update',
      ])
        expect(list).toContain(name);
    });

    it('says the person always completes the payment', () => {
      expect(mcpInstructions(false)).toMatch(/person always (completes|pays)/i);
    });

    it('omits credits_purchase and payment_status when self-hosted', () => {
      const text = mcpInstructions(true);
      expect(text).toContain('credits_balance');
      expect(text).not.toContain('credits_purchase');
      expect(text).not.toContain('payment_status');
    });

    it('tool descriptions point to the next step of the route', () => {
      expect(COMPANY_CREATE_TOOL.description).toContain('certificate_upload');
      expect(CERTIFICATE_UPLOAD_TOOL.description).toContain(
        'company_fiscal_status',
      );
      expect(CREDITS_PURCHASE_TOOL.description).toContain('payment_status');
    });
  });
});
