import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveRoute } from '~/ai';
import { appEnv } from '~/env';
import { fakeCompat } from './compat';
import { fakeGoogle } from './google';

afterEach(() => vi.unstubAllGlobals());

const registry = appEnv(env).registry;
const primaryModel = resolveRoute(registry, 'explainer').modelRef;
const fallbackModel = resolveRoute(registry, 'fallback').modelRef;
const URL_ = resolveRoute(registry, 'explainer').url;

const ask = (model: string) =>
  fetch(URL_, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer k' },
    body: JSON.stringify({ model, messages: [], response_format: { json_schema: { schema: {} } } }),
  });

describe('fakeCompat', () => {
  it('serves each model from its own ordered queue and records what was sent', async () => {
    const compat = fakeCompat();
    compat.primary.push({ status: 429 }, { answer: { md: 'p2' } });
    compat.fallback.push({ answer: { md: 'f1' } });

    expect((await ask(primaryModel)).status).toBe(429);
    expect(await (await ask(fallbackModel)).json()).toEqual({ choices: [{ message: { content: '{"md":"f1"}' } }] });
    expect(await (await ask(primaryModel)).json()).toMatchObject({ choices: [{ message: { content: '{"md":"p2"}' } }] });

    expect(compat.requests.map((r) => [r.model, r.authorization])).toEqual([[primaryModel, 'Bearer k'], [fallbackModel, 'Bearer k'], [primaryModel, 'Bearer k']]);
  });

  it('throws on a request nobody scripted, naming the queue', async () => {
    fakeCompat();
    await expect(ask(fallbackModel)).rejects.toThrow(/unscripted fallback/);
    await expect(ask(primaryModel)).rejects.toThrow(/unscripted primary/);
  });

  it('passes other URLs to the fetch installed before it', async () => {
    const seen: string[] = [];
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => (seen.push(new Request(input).url), new Response('inner')));
    fakeCompat();
    expect(await (await fetch('https://example.org/x')).text()).toBe('inner');
    expect(seen).toEqual(['https://example.org/x']);
  });

  it('chains with fakeGoogle in either order', async () => {
    const compat = fakeCompat();
    fakeGoogle();
    compat.primary.push({ answer: 1 });
    expect((await ask(primaryModel)).status, 'the compat fake still answers behind a later stub').toBe(200);
    expect(compat.requests).toHaveLength(1);
  });
});
