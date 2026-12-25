import { expect } from 'vitest';
import { app, form } from '../support';
import { attr } from './page';

export interface ToolResult {
  isError?: boolean;
  content: { type: 'text'; text: string }[];
  // Each tool answers with its own shape, and each test names the fields it expects.
  structuredContent?: any;
}

export interface McpReply {
  status: number;
  result: ToolResult | null;
  error: { code: number; message: string } | null;
  wwwAuthenticate: string | null;
}

async function rpc(method: string, params: unknown, token?: string): Promise<{ res: Response; body: { result?: unknown; error?: { code: number; message: string } } | null }> {
  const res = await app('/mcp', {
    method: 'POST',
    headers: {
      accept: 'application/json, text/event-stream',
      'content-type': 'application/json',
      ...(token === undefined ? {} : { authorization: token.startsWith('Bearer ') ? token : `Bearer ${token}` }),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const text = await res.text();
  const payload = res.headers.get('content-type')?.includes('text/event-stream')
    ? text
        .split('\n')
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trim())
        .at(-1)
    : text;
  let body = null;
  try {
    body = payload ? JSON.parse(payload) : null;
  } catch {}
  return { res, body };
}

const reply = ({ res, body }: Awaited<ReturnType<typeof rpc>>): McpReply => ({
  status: res.status,
  result: (body?.result as ToolResult | undefined) ?? null,
  error: body?.error ?? null,
  wwwAuthenticate: res.headers.get('www-authenticate'),
});

export async function mcp(name: string, args: Record<string, unknown> = {}, token?: string): Promise<McpReply> {
  return reply(await rpc('tools/call', { name, arguments: args }, token));
}

export async function mcpList(token?: string): Promise<{ status: number; tools: { name: string; description: string; annotations?: { readOnlyHint?: boolean }; inputSchema: { properties?: Record<string, unknown>; required?: string[] } }[] }> {
  const { res, body } = await rpc('tools/list', {}, token);
  return { status: res.status, tools: ((body?.result as { tools?: never[] } | undefined)?.tools ?? []) as never };
}

/** The structured data of a call that must have succeeded. */
export async function mcpOk(name: string, args: Record<string, unknown> = {}, token?: string) {
  const r = await mcp(name, args, token);
  expect(r.status, `${name} status`).toBe(200);
  expect(r.result?.isError ?? false, `${name} failed: ${r.result?.content[0]?.text ?? JSON.stringify(r.error)}`).toBe(false);
  return r.result!.structuredContent;
}

/** Creates a token through the real account page and returns the secret it shows once. */
export async function mintToken(cookie: string, label = 'agent'): Promise<string> {
  const res = await form('/account/tokens', cookie, { label });
  expect(res.status).toBe(200);
  const [secret] = await attr(await res.text(), '#secret', 'value');
  return secret!;
}

/** Revokes every active token of the signed-in user through the real revoke form. */
export async function revokeAllTokens(cookie: string): Promise<void> {
  const account = await (await app('/account', { headers: { cookie } })).text();
  for (const id of await attr(account, '.token-row input[name=id]', 'value')) {
    expect((await form('/account/tokens/revoke', cookie, { id: id! })).status).toBe(303);
  }
}
