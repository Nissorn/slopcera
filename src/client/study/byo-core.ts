import type { ByoPrompt, CiteView } from '~/domain/study';

export interface ByoProvider {
  id: string;
  label: string;
  url: string;
  model: string;
  /** `json_schema` gives strict output; `json_object` sends the schema in the system message instead. */
  responseFormat: 'json_schema' | 'json_object';
  keyHint: string;
}

const isText = (v: unknown): v is string => typeof v === 'string' && v.length > 0;

/** Checks config/byo-providers.json. Throws on a malformed entry so a bad edit fails the build or the test, not a learner. */
export function parseProviders(raw: unknown): ByoProvider[] {
  const list = (raw as { providers?: unknown })?.providers;
  if (!Array.isArray(list) || list.length === 0) throw new Error('byo-providers.json needs a non-empty "providers" array');
  const seen = new Set<string>();
  return list.map((p: Record<string, unknown>, i) => {
    const at = `byo-providers.json providers[${i}]`;
    if (!isText(p.id) || !isText(p.label) || !isText(p.url) || !isText(p.model) || !isText(p.keyHint)) throw new Error(`${at}: id, label, url, model, and keyHint are required`);
    if (!p.url.startsWith('https://')) throw new Error(`${at}: url must be https`);
    if (p.responseFormat !== 'json_schema' && p.responseFormat !== 'json_object') throw new Error(`${at}: responseFormat must be json_schema or json_object`);
    if (seen.has(p.id)) throw new Error(`${at}: duplicate id ${p.id}`);
    seen.add(p.id);
    return { id: p.id, label: p.label, url: p.url, model: p.model, responseFormat: p.responseFormat, keyHint: p.keyHint };
  });
}

export interface ByoRequest {
  url: string;
  init: { method: 'POST'; headers: Record<string, string>; body: string };
}

/** The request the browser sends straight to the provider. The key appears in this one header and nowhere else. */
export function buildRequest(provider: ByoProvider, key: string, prompt: Pick<ByoPrompt, 'system' | 'user' | 'schema'>): ByoRequest {
  const strict = provider.responseFormat === 'json_schema';
  const system = strict ? prompt.system : `${prompt.system}\n\nReply with one JSON object that matches this JSON schema:\n${JSON.stringify(prompt.schema)}`;
  const body = {
    model: provider.model,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: prompt.user },
    ],
    response_format: strict ? { type: 'json_schema', json_schema: { name: 'output', strict: true, schema: prompt.schema } } : { type: 'json_object' },
  };
  return {
    url: provider.url,
    init: { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify(body) },
  };
}

export type ByoReply = { ok: true; md: string; cites: CiteView[] } | { ok: false; error: string };

const MAX_CITES = 4;

/**
 * Reads a chat-completion body. Cites outside `allowed` are dropped, because the model cannot have
 * drawn on a passage the lesson does not hold. A reply left with no allowed cite is refused.
 */
export function parseReply(body: unknown, allowed: readonly CiteView[]): ByoReply {
  const content = (body as { choices?: { message?: { content?: unknown } }[] } | null)?.choices?.[0]?.message?.content;
  if (typeof content !== 'string') return { ok: false, error: 'The provider sent no answer.' };

  let json: unknown;
  try {
    json = JSON.parse(content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''));
  } catch {
    return { ok: false, error: 'The provider did not reply with JSON.' };
  }
  const { md, cites } = (json ?? {}) as { md?: unknown; cites?: unknown };
  if (typeof md !== 'string' || md.trim() === '') return { ok: false, error: 'The provider sent an empty explanation.' };

  const byId = new Map(allowed.map((c) => [c.chunkId as string, c]));
  const kept: CiteView[] = [];
  for (const id of Array.isArray(cites) ? cites : []) {
    const hit = typeof id === 'string' ? byId.get(id) : undefined;
    if (hit && !kept.includes(hit)) kept.push(hit);
  }
  if (kept.length === 0) return { ok: false, error: 'The explanation cited no passage from this lesson, so it was not shown.' };
  return { ok: true, md: md.trim(), cites: kept.slice(0, MAX_CITES) };
}

/** One sentence for a failed provider call. `status` is 0 when the request never completed. */
export function failureMessage(status: number, provider: Pick<ByoProvider, 'label'>): string {
  if (status === 401 || status === 403) return `${provider.label} rejected your key. Check it or replace it.`;
  if (status === 429) return `${provider.label} says you are over its rate limit. Try again in a minute.`;
  if (status === 0) return `Could not reach ${provider.label}. Check your connection.`;
  if (status >= 500) return `${provider.label} is having trouble (HTTP ${status}). Try again shortly.`;
  return `${provider.label} refused the request (HTTP ${status}).`;
}

/** The slice of `Storage` the vault uses, so tests can pass a Map-backed stand-in. */
export interface KeyStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface StoredKey {
  providerId: string;
  key: string;
  remembered: boolean;
}

export const KEY_SLOT = 'slopsera:byo-key';

/** Holds the learner's key: in session storage by default, in local storage once they choose to remember it. */
export function createVault(session: KeyStore, local: KeyStore) {
  const read = (store: KeyStore, remembered: boolean): StoredKey | null => {
    try {
      const v = JSON.parse(store.getItem(KEY_SLOT) ?? 'null') as { providerId?: unknown; key?: unknown } | null;
      return v && isText(v.providerId) && isText(v.key) ? { providerId: v.providerId, key: v.key, remembered } : null;
    } catch {
      return null;
    }
  };
  const drop = (store: KeyStore) => {
    try {
      store.removeItem(KEY_SLOT);
    } catch {
      /* storage blocked */
    }
  };
  return {
    load: (): StoredKey | null => read(session, false) ?? read(local, true),
    /** False when the browser refused to store the key; nothing is kept then. */
    save(providerId: string, key: string, remember: boolean): boolean {
      const trimmed = key.trim();
      if (trimmed === '') return false;
      drop(session);
      drop(local);
      try {
        (remember ? local : session).setItem(KEY_SLOT, JSON.stringify({ providerId, key: trimmed }));
        return true;
      } catch {
        return false;
      }
    },
    remove() {
      drop(session);
      drop(local);
    },
  };
}
