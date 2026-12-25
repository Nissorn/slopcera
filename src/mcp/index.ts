import { McpServer } from '@modelcontextprotocol/server';
import { createMcpHandler } from 'agents/mcp/server';
import { millis } from '~/domain';
import { appEnv } from '~/env';
import { resolveCaller } from './auth';
import { TOOLS } from './tools';
import { register } from './tool';

export const MCP_PATH = '/mcp';

const SERVER = { name: 'slopsera', version: '1.0.0' };

/** Never reads cookies. A presented token that cannot act is a 401 for the whole request, read tools included. */
export async function serveMcp(request: Request, env: unknown): Promise<Response> {
  const app = appEnv(env);
  const now = millis(Date.now());
  const caller = await resolveCaller(app.db, request.headers.get('authorization'), now);
  if (caller.kind === 'rejected') {
    return new Response(JSON.stringify({ error: caller.description }), {
      status: 401,
      headers: {
        'content-type': 'application/json',
        'cache-control': 'no-store',
        'www-authenticate': `Bearer error="invalid_token", error_description="${caller.description}"`,
      },
    });
  }
  const ctx = { app, origin: new URL(request.url).origin, now, caller };
  const handler = createMcpHandler(
    () => {
      const server = new McpServer(SERVER);
      register(server, TOOLS, ctx);
      return server;
    },
    // Origin checks defend a cookie-authenticated or localhost server. This one takes bearer tokens only, so browser clients such as the MCP Inspector may call it.
    { route: MCP_PATH, allowedOriginHostnames: '*' },
  );
  return handler.fetch(request);
}
