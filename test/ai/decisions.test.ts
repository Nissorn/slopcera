import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { type DecisionRequest, OFFLINE_MESSAGE, createAiClient, resolveRoute } from '~/ai';
import { appEnv } from '~/env';
import { type DecisionsReply, fakeDecisionsGateway } from '../fakes/gateway';

const base = { ...env, GEMINI_API_KEY: 'gemini-secret' };
const app = (demo = false) => appEnv({ ...base, DEMO_MODE: demo ? 'true' : 'false' });
const route = resolveRoute(app().registry, 'judge');

const question = { instructions: 'Is it so?', criteria: { yes: 'It is.', no: 'It is not.' } };
const uniqueRequest = (over: Partial<DecisionRequest> = {}): DecisionRequest => ({
  step: 'judge',
  key: [crypto.randomUUID()],
  promptVersion: 'test-v1',
  input: 'Shared passage.',
  questions: { c0: question },
  ...over,
});
const yes = { c0: { choice: 'yes', probabilities: { yes: 0.9, no: 0.1 } } };

function client(replies: readonly DecisionsReply[], demo = false) {
  const gateway = fakeDecisionsGateway(replies);
  return { ai: createAiClient(app(demo), gateway.fetch), requests: gateway.requests };
}

describe('decide', () => {
  it('posts the questions to the Decisions endpoint with the key in x-goog-api-key', async () => {
    const { ai, requests } = client([{ status: 200, answers: yes, usage: { input: 700, output: 0 } }]);
    const out = await ai.decide(uniqueRequest());
    expect(out).toEqual({ kind: 'ok', value: yes, modelRef: route.modelRef, cached: false, usage: { input: 700, output: 0 } });
    const [sent] = requests;
    expect(sent!.url).toBe(route.url);
    expect(sent!.apiKey).toBe('gemini-secret');
    expect(sent!.authorization).toBeNull();
    expect(sent!.cacheKey).toBeTruthy();
    expect(sent!.body).toEqual({ model: route.model, input: 'Shared passage.', questions: { c0: { type: 'choice', ...question } } });
  });

  it('returns the cached answer for the same key without a second request', async () => {
    const req = uniqueRequest();
    const { ai, requests } = client([{ status: 200, answers: yes }]);
    await ai.decide(req);
    expect(await ai.decide(req)).toMatchObject({ kind: 'ok', cached: true, value: yes });
    expect(requests).toHaveLength(1);
  });

  it('asks again when a key part or the prompt version changes', async () => {
    const req = uniqueRequest();
    const { ai, requests } = client([{ status: 200, answers: yes }, { status: 200, answers: yes }, { status: 200, answers: yes }]);
    await ai.decide(req);
    await ai.decide({ ...req, key: [...req.key, 'again'] });
    await ai.decide({ ...req, promptVersion: 'test-v2' });
    expect(requests).toHaveLength(3);
  });

  it('turns a cache miss into "offline" in demo mode, and still serves a cached answer', async () => {
    const req = uniqueRequest();
    const offline = client([], true);
    expect(await offline.ai.decide(req)).toEqual({ kind: 'offline', message: OFFLINE_MESSAGE });
    expect(offline.requests).toHaveLength(0);

    await client([{ status: 200, answers: yes }]).ai.decide(req);
    const demo = client([], true);
    expect(await demo.ai.decide(req)).toMatchObject({ kind: 'ok', cached: true, value: yes });
    expect(demo.requests).toHaveLength(0);
  });

  it('asks the fallback Decisions model once when the first is rate limited, and caches its answer under that model', async () => {
    const req = uniqueRequest();
    const { ai, requests } = client([{ status: 429 }, { status: 200, answers: yes }]);
    expect(await ai.decide(req)).toMatchObject({ kind: 'ok', value: yes, modelRef: route.fallback!.modelRef, cached: false });
    expect(requests.map((r) => [r.url, r.body.model])).toEqual([
      [route.url, route.model],
      [route.url, route.fallback!.model],
    ]);
    expect(requests[1]!.body.questions, 'the same questions').toEqual(requests[0]!.body.questions);
    expect(await ai.decide(req)).toMatchObject({ kind: 'ok', cached: true, modelRef: route.fallback!.modelRef });
  });

  it('reports rate-limited when both Decisions models are rate limited, after one request each', async () => {
    const { ai, requests } = client([{ status: 429 }, { status: 429 }]);
    expect(await ai.decide(uniqueRequest())).toEqual({ kind: 'rate-limited', step: 'judge' });
    expect(requests).toHaveLength(2);
  });

  it('throws on a server error so a caller can retry', async () => {
    await expect(client([{ status: 500 }]).ai.decide(uniqueRequest())).rejects.toThrow(/500/);
  });

  it('reports a response without answers as invalid, and caches nothing', async () => {
    const req = uniqueRequest();
    const gateway = { fetch: (async () => Response.json({ answers: { c0: { choice: 3 } } })) as typeof fetch };
    const out = await createAiClient(app(), gateway.fetch).decide(req);
    expect(out).toMatchObject({ kind: 'invalid', modelRef: route.modelRef });
    expect(out.kind === 'invalid' && out.issues.join()).toMatch(/c0/);

    const retry = client([{ status: 200, answers: yes }]);
    expect(await retry.ai.decide(req)).toMatchObject({ kind: 'ok', cached: false });
  });
});
