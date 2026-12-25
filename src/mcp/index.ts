import { McpServer } from '@modelcontextprotocol/server';
import { createMcpHandler } from 'agents/mcp/server';

export const MCP_PATH = '/mcp';

export function serveMcp(request: Request, _env: unknown): Promise<Response> {
  const handler = createMcpHandler(() => {
    const s = new McpServer({ name: 'slopsera', version: '0.0.0' });
    return s;
  }, { route: MCP_PATH });
  return handler.fetch(request);
}
