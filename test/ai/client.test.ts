import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { type AiRequest, OFFLINE_MESSAGE, createAiClient, resolveRoute } from '~/ai';
import { appEnv } from '~/env';
import { type Reply, answer, fakeGateway } from '../fakes/gateway';

const Answer = z.object({ md: z.string(), cites: z.array(z.string()) });
const good = { md: 'It follows the gradient.', cites: ['a'] };

const uniqueRequest = (over: Partial<AiRequest<z.infer<typeof Answer>>> = {}): AiRequest<z.infer<typeof Answer>> => ({
  step: 'explainer',
  key: [crypto.randomUUID(), 'highlighted text', 'cs'],
  promptVersion: 'explain-v1',
  prompt: { system: 'You explain.', user: [{ kind: 'text', text: 'Explain this.' }] },
  output: Answer,
  ...over,
});

const base = { ...env, GEMINI_API_KEY: 'gemini-secret', OPENROUTER_API_KEY: 'openrouter-secret' };
const app = (demo = false) => appEnv({ ...base, DEMO_MODE: demo ? 'true' : 'false' });
const registry = app().registry;
const repairs = registry.limits.repairAttempts;

function client(replies: readonly Reply[], demo = false) {
  const gateway = fakeGateway(replies);
  return { ai: createAiClient(app(demo), gateway.fetch), requests: gateway.requests };
}

describe('DEMO_MODE', () => {
  it('turns a cache miss into "offline" without contacting the gateway', async () => {
    const { ai, requests } = client([], true);
    expect(await ai.run(uniqueRequest())).toEqual({ kind: 'offline', message: OFFLINE_MESSAGE });
    expect(requests).toHaveLength(0);
  });

  it('still serves a cached answer', async () => {
    const req = uniqueRequest();
    await client([answer(good)]).ai.run(req);
    const { ai, requests } = client([], true);
    expect(await ai.run(req)).toMatchObject({ kind: 'ok', cached: true, value: good });
    expect(requests).toHaveLength(0);
  });
});

describe('the AI Gateway token', () => {
  const clientWith = (token: string, replies: readonly Reply[]) => {
    const gateway = fakeGateway(replies);
    return { ai: createAiClient(appEnv({ ...base, DEMO_MODE: 'false', AI_GATEWAY_TOKEN: token }), gateway.fetch), ...gateway };
  };
  const pdf = () => ({ body: new Response('%PDF-').body!, size: 5, mimeType: 'application/pdf', displayName: 'p' });

  it('goes with every request to the gateway', async () => {
    const { ai, requests } = clientWith('gw-secret', [answer(good)]);
    await ai.run(uniqueRequest());
    expect(requests[0]!.gatewayAuthorization).toBe('Bearer gw-secret');
  });

  it('never reaches the provider URL an upload continues on', async () => {
    const { ai, uploads } = clientWith('gw-secret', []);
    await ai.upload('ocr', pdf());
    expect(uploads[0]!.startHeaders.get('cf-aig-authorization')).toBe('Bearer gw-secret');
    expect(uploads[0]!.headers.get('cf-aig-authorization')).toBeNull();
  });

  it('is left out when none is set', async () => {
    const { ai, requests } = clientWith('', [answer(good)]);
    await ai.run(uniqueRequest());
    expect(requests[0]!.gatewayAuthorization).toBeNull();
  });
});

describe('a live call', () => {
  it("goes to the registry's route for the step, with the key, a schema, and the prompt", async () => {
    const route = resolveRoute(registry, 'explainer');
    const { ai, requests } = client([answer(good, { input: 120, output: 30 })]);
    const out = await ai.run(uniqueRequest());
    expect(out).toEqual({ kind: 'ok', value: good, modelRef: route.modelRef, cached: false, usage: { input: 120, output: 30 } });
    const [sent] = requests;
    expect(sent!.url).toBe(route.url);
    expect(sent!.authorization).toBe('Bearer gemini-secret');
    expect(sent!.body.model).toBe(route.modelRef);
    expect(sent!.body.response_format.type).toBe('json_schema');
    expect(sent!.body.response_format.json_schema.schema).toMatchObject({ type: 'object', required: ['md', 'cites'] });
    expect(sent!.body.messages.map((m) => [m.role, m.content])).toEqual([['system', 'You explain.'], ['user', 'Explain this.']]);
  });

  it('reads each step from its own registry route', async () => {
    const { ai, requests } = client([answer(good)]);
    await ai.run(uniqueRequest({ step: 'quiz' }));
    expect(requests[0]!.body.model).toBe(resolveRoute(registry, 'quiz').modelRef);
  });

  it('returns the cached answer for the same key without a second request', async () => {
    const req = uniqueRequest();
    const { ai, requests } = client([answer(good)]);
    await ai.run(req);
    expect(await ai.run(req)).toMatchObject({ kind: 'ok', cached: true, value: good });
    expect(requests).toHaveLength(1);
  });

  it('asks again when the key or the prompt version changes', async () => {
    const req = uniqueRequest();
    const { ai, requests } = client([answer(good), answer(good), answer(good)]);
    await ai.run(req);
    await ai.run({ ...req, key: [...req.key, 'physics'] });
    await ai.run({ ...req, promptVersion: 'explain-v2' });
    expect(requests).toHaveLength(3);
  });

  it('treats a cached answer that no longer fits the schema as a miss', async () => {
    const req = uniqueRequest();
    await client([answer(good)]).ai.run(req);
    const { ai, requests } = client([answer({ md: 'v2', cites: [], extra: 1 })]);
    expect(await ai.run({ ...req, output: z.object({ md: z.string(), cites: z.array(z.string()), extra: z.number() }) })).toMatchObject({
      kind: 'ok',
      cached: false,
    });
    expect(requests).toHaveLength(1);
  });

  it('fails loudly when the provider key is not set', async () => {
    const noKey = createAiClient(appEnv({ ...env, GEMINI_API_KEY: undefined }), fakeGateway([answer(good)]).fetch);
    await expect(noKey.run(uniqueRequest())).rejects.toThrow(/GEMINI_API_KEY/);
  });

  it('throws on a server error so a Workflow step can retry', async () => {
    const { ai } = client([{ status: 500 }]);
    await expect(ai.run(uniqueRequest())).rejects.toThrow(/500/);
  });
});

describe('rate limits', () => {
  it('retries once on the fallback route when the step allows it', async () => {
    const fallback = resolveRoute(registry, 'fallback');
    const { ai, requests } = client([{ status: 429 }, answer(good)]);
    expect(await ai.run(uniqueRequest())).toMatchObject({ kind: 'ok', value: good, modelRef: fallback.modelRef, cached: false });
    expect(requests.map((r) => r.body.model)).toEqual([resolveRoute(registry, 'explainer').modelRef, fallback.modelRef]);
    expect(requests[1]!.url).toBe(fallback.url);
    expect(requests[1]!.authorization).toBe('Bearer openrouter-secret');
  });

  it('reports rate-limited when the fallback is limited too, after exactly two requests', async () => {
    const { ai, requests } = client([{ status: 429 }, { status: 429 }]);
    expect(await ai.run(uniqueRequest())).toEqual({ kind: 'rate-limited', step: 'explainer' });
    expect(requests).toHaveLength(2);
  });

  it('does not fall back for a step configured to fail', async () => {
    const strict = structuredClone(registry);
    strict.steps.explainer.onRateLimit = 'fail';
    const gateway = fakeGateway([{ status: 429 }]);
    const ai = createAiClient(appEnv({ ...base, MODEL_REGISTRY: strict }), gateway.fetch);
    expect(await ai.run(uniqueRequest())).toEqual({ kind: 'rate-limited', step: 'explainer' });
    expect(gateway.requests).toHaveLength(1);
  });
});

describe('a Decisions step', () => {
  it('is refused by run(), even when a cached answer exists', async () => {
    const { ai, requests } = client([]);
    await expect(ai.run(uniqueRequest({ step: 'judge' }))).rejects.toThrow(/decide\(\)/);
    expect(requests).toHaveLength(0);
  });

  it('is the only kind of step decide() accepts', async () => {
    const { ai } = client([]);
    await expect(ai.decide({ step: 'lesson', key: ['k'], promptVersion: 'v', input: 'i', questions: {} })).rejects.toThrow(/run\(\)/);
  });
});

describe('invalid output', () => {
  it('repairs by sending the issues back, then returns the corrected value', async () => {
    const { ai, requests } = client([{ status: 200, content: '{"md": 3}' }, answer(good)]);
    expect(await ai.run(uniqueRequest())).toMatchObject({ kind: 'ok', value: good });
    const repair = requests[1]!.body.messages.map((m) => m.role);
    expect(repair).toEqual(['system', 'user', 'assistant', 'user']);
    expect(requests[1]!.body.messages[3]!.content).toMatch(/md/);
    expect(requests[0]!.cacheKey).toBeTruthy();
    expect(requests[1]!.cacheKey).not.toBe(requests[0]!.cacheKey);
  });

  it('repairs text that is not JSON', async () => {
    const { ai } = client([{ status: 200, content: 'Sure! Here you go' }, answer(good)]);
    expect(await ai.run(uniqueRequest())).toMatchObject({ kind: 'ok', value: good });
  });

  it('gives "invalid" with the issues after the configured repair attempts, and caches nothing', async () => {
    const req = uniqueRequest();
    const bad: Reply = { status: 200, content: '{"md": 3}' };
    const first = client(Array(repairs + 1).fill(bad));
    const out = await first.ai.run(req);
    expect(out).toMatchObject({ kind: 'invalid', modelRef: resolveRoute(registry, 'explainer').modelRef });
    expect(out.kind === 'invalid' && out.issues.join()).toMatch(/md/);
    expect(first.requests).toHaveLength(repairs + 1);

    const second = client([answer(good)]);
    expect(await second.ai.run(req)).toMatchObject({ kind: 'ok', cached: false });
    expect(second.requests, 'an invalid answer was not cached').toHaveLength(1);
  });

  it('adds token usage across repairs', async () => {
    const { ai } = client([{ status: 200, content: '{}', usage: { input: 10, output: 5 } }, answer(good, { input: 12, output: 6 })]);
    expect(await ai.run(uniqueRequest())).toMatchObject({ usage: { input: 22, output: 11 } });
  });
});

describe('the gemini-native adapter', () => {
  const file = { kind: 'file', uri: 'https://files.fake.test/files/doc', mimeType: 'application/pdf' } as const;
  const ocr = (over: Partial<AiRequest<z.infer<typeof Answer>>> = {}) =>
    uniqueRequest({ step: 'ocr', prompt: { system: 'You transcribe.', user: [file, { kind: 'text', text: 'Transcribe it.' }] }, ...over });

  it('sends generateContent with the system prompt, the file part, a JSON schema, and the Google key header', async () => {
    const route = resolveRoute(registry, 'ocr');
    const { ai, requests } = client([answer(good, { input: 900, output: 40 })]);
    const out = await ai.run(ocr());
    expect(out).toEqual({ kind: 'ok', value: good, modelRef: route.modelRef, cached: false, usage: { input: 900, output: 40 } });
    const [sent] = requests;
    expect(sent!.url).toBe(route.url);
    expect(sent!.apiKey).toBe('gemini-secret');
    expect(sent!.authorization).toBeNull();
    expect(sent!.native).toMatchObject({
      systemInstruction: { parts: [{ text: 'You transcribe.' }] },
      contents: [{ role: 'user', parts: [{ fileData: { mimeType: 'application/pdf', fileUri: file.uri } }, { text: 'Transcribe it.' }] }],
      generationConfig: { responseMimeType: 'application/json', responseJsonSchema: { type: 'object', required: ['md', 'cites'] } },
    });
    expect(sent!.native!.generationConfig.responseJsonSchema).not.toHaveProperty('$schema');
  });

  it('repairs with the answer as a model turn and the issues as the next user turn', async () => {
    const { ai, requests } = client([{ status: 200, content: '{"md": 3}' }, answer(good)]);
    expect(await ai.run(ocr())).toMatchObject({ kind: 'ok', value: good });
    const turns = requests[1]!.native!.contents;
    expect(turns.map((t) => t.role)).toEqual(['user', 'model', 'user']);
    expect(turns[2]!.parts[0]).toMatchObject({ text: expect.stringMatching(/md/) });
  });

  it('reads an answer with no candidate as invalid output to repair, not a crash', async () => {
    const { ai } = client([{ status: 200, blocked: true }, answer(good)]);
    expect(await ai.run(ocr())).toMatchObject({ kind: 'ok', value: good });
  });

  it('refuses a file part on a compat route', async () => {
    const { ai, requests } = client([answer(good)]);
    await expect(ai.run(uniqueRequest({ prompt: { system: 's', user: [file] } }))).rejects.toThrow(/file/);
    expect(requests).toHaveLength(0);
  });
});

describe('upload', () => {
  const pdf = (bytes: number[]) => new Blob([new Uint8Array(bytes)]).stream();
  const file = (bytes: number[]) => ({ body: pdf(bytes), size: bytes.length, mimeType: 'application/pdf', displayName: 'doc-1' });

  it('starts a resumable session, then streams the bytes to the returned URL and finalizes', async () => {
    const gateway = fakeGateway([]);
    const ai = createAiClient(app(), gateway.fetch);
    const uploaded = await ai.upload('ocr', file([37, 80, 68, 70, 45]));
    expect(uploaded).toEqual({ uri: 'https://files.fake.test/files/fake', mimeType: 'application/pdf' });

    const [sent] = gateway.uploads;
    expect(sent!.startUrl).toBe(resolveRoute(registry, 'ocr').uploadUrl);
    expect(sent!.startUrl).toMatch(/\/google-ai-studio\/upload\/v1beta\/files$/);
    expect(sent!.startHeaders.get('x-goog-api-key')).toBe('gemini-secret');
    expect(sent!.startHeaders.get('x-goog-upload-protocol')).toBe('resumable');
    expect(sent!.startHeaders.get('x-goog-upload-command')).toBe('start');
    expect(sent!.startHeaders.get('x-goog-upload-header-content-length')).toBe('5');
    expect(sent!.startHeaders.get('x-goog-upload-header-content-type')).toBe('application/pdf');
    expect(sent!.startBody).toEqual({ file: { display_name: 'doc-1' } });
    expect(sent!.target).toBe('https://upload.fake.test/session');
    expect(sent!.headers.get('x-goog-upload-command')).toBe('upload, finalize');
    expect(sent!.headers.get('x-goog-upload-offset')).toBe('0');
    expect(sent!.headers.get('x-goog-api-key'), 'the key stays off the returned URL').toBeNull();
    expect([...sent!.bytes]).toEqual([37, 80, 68, 70, 45]);
  });

  it.each([
    ['the start request fails', { failStart: 503 }, /503/],
    ['the start reply has no upload URL', { noTarget: true }, /x-goog-upload-url/],
    ['the file is still processing', { state: 'PROCESSING' }, /PROCESSING/],
  ])('throws when %s, so a Workflow step retries', async (_name, script, message) => {
    const ai = createAiClient(app(), fakeGateway([], script).fetch);
    await expect(ai.upload('ocr', file([1, 2, 3]))).rejects.toThrow(message);
  });

  it('throws in demo mode without contacting the gateway', async () => {
    const gateway = fakeGateway([]);
    await expect(createAiClient(app(true), gateway.fetch).upload('ocr', file([1]))).rejects.toThrow(OFFLINE_MESSAGE);
    expect(gateway.uploads).toHaveLength(0);
  });

  it('throws for a step whose route has no upload', async () => {
    const ai = createAiClient(app(), fakeGateway([]).fetch);
    await expect(ai.upload('lesson', file([1]))).rejects.toThrow(/gemini-native/);
  });
});
