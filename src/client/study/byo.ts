import type { ByoPrompt } from '~/domain/study';
import config from '../../../config/byo-providers.json';
import { type ByoProvider, type ByoReply, type KeyStore, buildRequest, createVault, failureMessage, parseProviders, parseReply } from './byo-core';

/**
 * The only module that reads the learner's key. It goes to the provider URL from
 * config/byo-providers.json and nowhere else: not to Slopsera, not into a request body we build for it.
 */
export const PROVIDERS: readonly ByoProvider[] = parseProviders(config);

function storage(pick: () => Storage): KeyStore {
  try {
    return pick();
  } catch {
    const mem = new Map<string, string>();
    return { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v), removeItem: (k) => void mem.delete(k) };
  }
}

const vault = createVault(storage(() => window.sessionStorage), storage(() => window.localStorage));

export interface KeyStatus {
  provider: ByoProvider;
  remembered: boolean;
}

/** Which provider the stored key is for, without the key itself. */
export function keyStatus(): KeyStatus | null {
  const stored = vault.load();
  const provider = PROVIDERS.find((p) => p.id === stored?.providerId);
  return stored && provider ? { provider, remembered: stored.remembered } : null;
}

export const hasKey = (): boolean => keyStatus() !== null;

export const saveKey = (providerId: string, key: string, remember: boolean): boolean => PROVIDERS.some((p) => p.id === providerId) && vault.save(providerId, key, remember);

export const removeKey = (): void => vault.remove();

/** Asks the learner's own provider for an explanation. Never throws. */
export async function byoAsk(prompt: ByoPrompt): Promise<ByoReply> {
  const stored = vault.load();
  const provider = PROVIDERS.find((p) => p.id === stored?.providerId);
  if (!stored || !provider) return { ok: false, error: 'Add your key first.' };

  const req = buildRequest(provider, stored.key, prompt);
  let res: Response;
  try {
    res = await fetch(req.url, req.init);
  } catch {
    return { ok: false, error: failureMessage(0, provider) };
  }
  if (!res.ok) return { ok: false, error: failureMessage(res.status, provider) };
  return parseReply(await res.json().catch(() => null), prompt.allowedCites);
}
