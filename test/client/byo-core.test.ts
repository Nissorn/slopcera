import { describe, expect, it } from 'vitest';
import config from '../../config/byo-providers.json';
import { type ByoProvider, KEY_SLOT, buildRequest, createVault, failureMessage, parseProviders, unreachableMessage, parseReply } from '~/client/study/byo-core';
import type { CiteView } from '~/domain/study';

const cite = (n: number): CiteView => ({ chunkId: `abcdef12-p${n}-c0` as CiteView['chunkId'], page: n });
const allowed = [cite(1), cite(2), cite(3)];

const strict: ByoProvider = { id: 'p', label: 'Prov', url: 'https://api.example.com/v1/chat/completions', model: 'm-1', responseFormat: 'json_schema', keyHint: 'h' };
const loose: ByoProvider = { ...strict, responseFormat: 'json_object' };
const prompt = { system: 'Be brief.', user: 'Explain x.', schema: { type: 'object', properties: { md: { type: 'string' } } } };

const reply = (content: unknown) => ({ choices: [{ message: { content: typeof content === 'string' ? content : JSON.stringify(content) } }] });

describe('config/byo-providers.json', () => {
  const providers = parseProviders(config);

  it('is well formed and lists only https endpoints', () => {
    expect(providers.length).toBeGreaterThan(0);
    for (const p of providers) expect(p.url).toMatch(/^https:\/\//);
  });

  it('has an entry for each provider whose CORS preflight was checked', () => {
    expect(providers.map((p) => p.id).sort()).toEqual(['gemini', 'groq', 'mistral', 'openai', 'openrouter']);
  });

  it('rejects a malformed file', () => {
    expect(() => parseProviders({})).toThrow(/providers/);
    expect(() => parseProviders({ providers: [{ ...strict, url: 'http://x' }] })).toThrow(/https/);
    expect(() => parseProviders({ providers: [{ ...strict, responseFormat: 'xml' }] })).toThrow(/responseFormat/);
    expect(() => parseProviders({ providers: [strict, strict] })).toThrow(/duplicate/);
  });
});

describe('buildRequest', () => {
  it('posts to the provider URL with the key only in the authorization header', () => {
    const req = buildRequest(strict, 'sk-secret', prompt);
    expect(req.url).toBe(strict.url);
    expect(req.init.method).toBe('POST');
    expect(req.init.headers).toEqual({ authorization: 'Bearer sk-secret', 'content-type': 'application/json' });
    expect(req.init.body).not.toContain('sk-secret');
  });

  it('sends the server prompt and the configured model, with strict JSON-schema output', () => {
    const body = JSON.parse(buildRequest(strict, 'k', prompt).init.body);
    expect(body.model).toBe('m-1');
    expect(body.messages).toEqual([
      { role: 'system', content: 'Be brief.' },
      { role: 'user', content: 'Explain x.' },
    ]);
    expect(body.response_format).toEqual({ type: 'json_schema', json_schema: { name: 'output', strict: true, schema: prompt.schema } });
  });

  it('puts the schema in the system message for providers without strict output', () => {
    const body = JSON.parse(buildRequest(loose, 'k', prompt).init.body);
    expect(body.response_format).toEqual({ type: 'json_object' });
    expect(body.messages[0].content).toContain('Be brief.');
    expect(body.messages[0].content).toContain(JSON.stringify(prompt.schema));
  });
});

describe('parseReply', () => {
  it('reads md and cites from a chat completion and resolves cites to pages', () => {
    const r = parseReply(reply({ md: ' It is a step. ', cites: [cite(2).chunkId, cite(1).chunkId] }), allowed);
    expect(r).toEqual({ ok: true, md: 'It is a step.', cites: [cite(2), cite(1)] });
  });

  it('accepts JSON wrapped in a code fence', () => {
    const r = parseReply(reply('```json\n{"md":"ok","cites":["abcdef12-p1-c0"]}\n```'), allowed);
    expect(r).toMatchObject({ ok: true, md: 'ok' });
  });

  it('drops cites the lesson does not hold and repeated cites, keeping the rest', () => {
    const r = parseReply(reply({ md: 'x', cites: ['deadbeef-p9-c0', cite(1).chunkId, cite(1).chunkId, 7] }), allowed);
    expect(r).toEqual({ ok: true, md: 'x', cites: [cite(1)] });
  });

  it('keeps at most four cites', () => {
    const many = [1, 2, 3, 4, 5].map(cite);
    const r = parseReply(reply({ md: 'x', cites: many.map((c) => c.chunkId) }), many);
    expect(r.ok && r.cites).toHaveLength(4);
  });

  it('refuses a reply left with no allowed cite', () => {
    expect(parseReply(reply({ md: 'x', cites: ['deadbeef-p9-c0'] }), allowed)).toMatchObject({ ok: false });
    expect(parseReply(reply({ md: 'x' }), allowed)).toMatchObject({ ok: false });
  });

  it('refuses an empty explanation, non-JSON text, and a body with no choices', () => {
    expect(parseReply(reply({ md: '  ', cites: [cite(1).chunkId] }), allowed)).toMatchObject({ ok: false });
    expect(parseReply(reply('not json'), allowed)).toMatchObject({ ok: false, error: expect.stringContaining('JSON') });
    expect(parseReply({ error: 'x' }, allowed)).toMatchObject({ ok: false });
    expect(parseReply(null, allowed)).toMatchObject({ ok: false });
  });
});

describe('failureMessage', () => {
  it('names the provider and what to do', () => {
    expect(failureMessage(401, strict)).toContain('rejected your key');
    expect(failureMessage(429, strict)).toContain('rate limit');
    expect(unreachableMessage(strict)).toContain('Could not reach Prov');
    expect(failureMessage(503, strict)).toContain('503');
  });
});

describe('key vault', () => {
  const store = () => {
    const m = new Map<string, string>();
    return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
  };

  it('keeps a new key in session storage only', () => {
    const [session, local] = [store(), store()];
    const vault = createVault(session, local);
    expect(vault.save('gemini', ' sk-1 ', false)).toBe(true);
    expect(vault.load()).toEqual({ providerId: 'gemini', key: 'sk-1', remembered: false });
    expect(session.m.has(KEY_SLOT)).toBe(true);
    expect(local.m.has(KEY_SLOT)).toBe(false);
  });

  it('moves the key to local storage when the learner chooses to remember it', () => {
    const [session, local] = [store(), store()];
    const vault = createVault(session, local);
    vault.save('gemini', 'sk-1', false);
    vault.save('gemini', 'sk-1', true);
    expect(vault.load()).toEqual({ providerId: 'gemini', key: 'sk-1', remembered: true });
    expect(session.m.has(KEY_SLOT)).toBe(false);
  });

  it('removes the key from both places', () => {
    const [session, local] = [store(), store()];
    const vault = createVault(session, local);
    vault.save('gemini', 'sk-1', true);
    vault.save('openai', 'sk-2', false);
    vault.remove();
    expect(vault.load()).toBeNull();
    expect(session.m.size + local.m.size).toBe(0);
  });

  it('refuses a blank key and keeps the old one', () => {
    const vault = createVault(store(), store());
    vault.save('gemini', 'sk-1', false);
    expect(vault.save('gemini', '   ', false)).toBe(false);
    expect(vault.load()?.key).toBe('sk-1');
  });

  it('reports a browser that refuses to store, and keeps nothing', () => {
    const blocked = { getItem: () => null, setItem: () => { throw new Error('quota'); }, removeItem: () => {} };
    const vault = createVault(blocked, blocked);
    expect(vault.save('gemini', 'sk-1', false)).toBe(false);
    expect(vault.load()).toBeNull();
  });

  it('ignores a stored value it cannot read', () => {
    const session = store();
    session.m.set(KEY_SLOT, '{broken');
    expect(createVault(session, store()).load()).toBeNull();
  });
});
