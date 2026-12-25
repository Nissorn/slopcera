import type { CallToolResult, McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { Millis, User } from '~/domain';
import type { AppEnv } from '~/env';
import type { Caller } from './auth';

export interface PublicCtx {
  app: AppEnv;
  origin: string;
  now: Millis;
  caller: Caller;
}
export interface TokenCtx extends PublicCtx {
  user: User;
}

export type ToolOutcome = { ok: true; data: Record<string, unknown> } | { ok: false; message: string; data?: Record<string, unknown> };
export const done = (data: Record<string, unknown>): ToolOutcome => ({ ok: true, data });
/** `data` rides along as structuredContent, for errors an agent should read as fields. */
export const refuse = (message: string, data?: Record<string, unknown>): ToolOutcome => ({ ok: false, message, ...(data ? { data } : {}) });

export const NEEDS_TOKEN = (origin: string) => `This tool needs a personal MCP token. Create one at ${origin}/account#tokens and send it as "Authorization: Bearer <token>".`;

interface Annotations {
  readOnlyHint: boolean;
  idempotentHint?: boolean;
  destructiveHint?: boolean;
}

type Description = string | ((origin: string) => string);

interface ToolSpec<S extends z.ZodRawShape, C> {
  name: string;
  description: Description;
  input: S;
  annotations: Annotations;
  run(input: z.infer<z.ZodObject<S>>, ctx: C): Promise<ToolOutcome>;
}

/** What `register` needs. The context a tool receives is fixed by how it was built: `publicTool` or `tokenTool`. */
export interface ToolDef {
  name: string;
  describe(origin: string): string;
  schema: z.ZodObject;
  annotations: Annotations;
  run(args: unknown, ctx: PublicCtx): Promise<ToolOutcome>;
}

// The SDK validates arguments against `schema` before calling `run`, so the cast restates what it already checked.
export function publicTool<S extends z.ZodRawShape>(spec: ToolSpec<S, PublicCtx>): ToolDef {
  return fromSpec(spec, (args, ctx) => spec.run(args, ctx));
}

/** The gate lives here: a handler written with `tokenTool` is never reached without a user, and receives one by type. */
export function tokenTool<S extends z.ZodRawShape>(spec: ToolSpec<S, TokenCtx>): ToolDef {
  return {
    ...fromSpec(spec, (args, ctx) =>
      ctx.caller.kind === 'user' ? spec.run(args, { ...ctx, user: ctx.caller.user }) : Promise.resolve(refuse(NEEDS_TOKEN(ctx.origin))),
    ),
    describe: (origin) => `Needs a personal MCP token. ${describe(spec.description, origin)}`,
  };
}

const describe = (d: Description, origin: string) => (typeof d === 'function' ? d(origin) : d);

function fromSpec<S extends z.ZodRawShape, C>(
  spec: ToolSpec<S, C>,
  run: (args: z.infer<z.ZodObject<S>>, ctx: PublicCtx) => Promise<ToolOutcome>,
): ToolDef {
  return {
    name: spec.name,
    describe: (origin) => describe(spec.description, origin),
    schema: z.object(spec.input),
    annotations: spec.annotations,
    run: (args, ctx) => run(args as z.infer<z.ZodObject<S>>, ctx),
  };
}

const text = (s: string) => [{ type: 'text' as const, text: s }];

async function call(tool: ToolDef, args: unknown, ctx: PublicCtx): Promise<CallToolResult> {
  try {
    const out = await tool.run(args, ctx);
    return out.ok
      ? { structuredContent: out.data, content: text(JSON.stringify(out.data)) }
      : { isError: true, content: text(out.message), ...(out.data ? { structuredContent: out.data } : {}) };
  } catch (e) {
    console.error(`mcp tool ${tool.name} failed`, e);
    return { isError: true, content: text('Slopsera hit an error. Try again in a minute.') };
  }
}

export function register(server: McpServer, tools: readonly ToolDef[], ctx: PublicCtx): void {
  for (const t of tools) {
    server.registerTool(t.name, { description: t.describe(ctx.origin), inputSchema: t.schema, annotations: t.annotations }, (args) => call(t, args, ctx));
  }
}
