import astro from '@astrojs/cloudflare/entrypoints/server';
import { MCP_PATH } from '~/agent/prompt';
import { serveMcp } from './mcp';

export default {
  ...astro,
  fetch(request: Request, env: unknown, ctx: ExecutionContext) {
    return new URL(request.url).pathname === MCP_PATH ? serveMcp(request, env) : astro.fetch(request, env as never, ctx);
  },
};
export { CompileWorkflow } from './compile/workflow';
