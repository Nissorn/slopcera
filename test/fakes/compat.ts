import { env } from 'cloudflare:workers';
import { vi } from 'vitest';
import { resolveRoute } from '~/ai';
import { appEnv } from '~/env';

/**
 * HTTP-seam fake for the OpenAI-compatible chat endpoint. Stubs global fetch, so the Worker under test
 * and the AI client both land on it. Requests to `/compat/chat/completions` are dispatched on
 * `body.model`: the registry's `fallback` step model reads `fallback`, anything else reads `primary`.
 * Each queue is ordered, and a request nobody scripted throws, so a test never passes on a silent
 * default. Every other URL goes to the fetch that was installed before, so this chains with
 * `fakeGoogle` and `fakeDecisions` in either order.
 */
export type CompatReply = { status: 429 } | { status: 500 } | { answer: unknown };

export interface CompatRequest {
  model: string;
  authorization: string | null;
  body: { model: string; messages: { role: string; content: string }[]; response_format: { json_schema: { schema: unknown } } };
}

export function fakeCompat() {
  const real = globalThis.fetch;
  const fallbackModel = resolveRoute(appEnv(env).registry, 'fallback').modelRef;
  const primary: CompatReply[] = [];
  const fallback: CompatReply[] = [];
  const requests: CompatRequest[] = [];

  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    if (!new URL(request.url).pathname.endsWith('/compat/chat/completions')) return real(input, init);
    const body = (await request.json()) as CompatRequest['body'];
    requests.push({ model: body.model, authorization: request.headers.get('authorization'), body });
    const queue = body.model === fallbackModel ? fallback : primary;
    const reply = queue.shift();
    if (!reply) throw new Error(`unscripted ${body.model === fallbackModel ? 'fallback' : 'primary'} request #${requests.length} (${body.model})`);
    if ('status' in reply) return new Response('', { status: reply.status });
    return Response.json({ choices: [{ message: { content: JSON.stringify(reply.answer) } }] });
  });

  return { primary, fallback, requests };
}
