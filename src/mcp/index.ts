import { McpServer } from '@modelcontextprotocol/server';
import { createMcpHandler } from 'agents/mcp/server';
import { millis } from '~/domain';
import { MCP_PATH } from '~/agent/prompt';
import { appEnv } from '~/env';
import { resolveCaller } from './auth';
import { TOOLS } from './tools';
import { register } from './tool';

const BEARER_ONLY_ANY_ORIGIN = { allowedOriginHostnames: '*' } as const;

const SERVER = { name: 'slopsera', version: '1.0.0' };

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
    { route: MCP_PATH, ...BEARER_ONLY_ANY_ORIGIN },
  );
  return handler.fetch(request);
}
