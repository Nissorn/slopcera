import { z } from 'zod';
import type { ModelStep } from '~/domain';
import type { AppEnv } from '~/env';
import { cacheGet, cachePut } from '~/store';
import { type ResolvedRoute, resolveRoute } from './registry';

/**
 * The one server-side path to a model. Every provider implementation (providers.ts) calls run();
 * nothing else in src/ may call fetch() on a model URL.
 *
 * run() hides, in order:
 *   1. cache key = sha256(step, promptVersion, ...key)   (the caller supplies identity, not the hash)
 *   2. D1 ai_cache lookup: a hit returns, no fetch, hits++
 *   3. DEMO_MODE and miss: { kind: 'offline' }           (no fetch, ever)
 *   4. resolve step -> route from the registry
 *   5. POST through AI Gateway (cf-aig-cache-key = the same key)
 *   6. 429: one try on the fallback route if the step allows it; 429 again -> 'rate-limited'
 *   7. parse with the caller's Zod schema; on failure resend with the issues appended,
 *      up to limits.repairAttempts times; then 'invalid'
 *   8. cachePut, return 'ok' with the modelRef and token usage (for compile_job records)
 * Network errors and 5xx THROW: a Workflow step retries with backoff, and an HTTP route returns 502.
 */

export const OFFLINE_MESSAGE = 'This answer is not available offline. The demo serves saved answers only.';

export interface Prompt {
  system: string;
  /** Text parts only in #2. #5 adds { kind: 'file', r2Key } for the gemini-native adapter. */
  user: readonly { kind: 'text'; text: string }[];
}

export interface AiRequest<T> {
  /** 'fallback' is never requested directly; it is reached through onRateLimit. */
  step: Exclude<ModelStep, 'fallback'>;
  /** Cache identity. Explainer: [lessonRowId, highlightedText, background]. Compile: [inputHash]. */
  key: readonly string[];
  /** Part of the cache identity: a new prompt must not serve old answers. */
  promptVersion: string;
  prompt: Prompt;
  output: z.ZodType<T>;
  /** Lesson version the entry belongs to (ai_cache.lesson_id), if any. */
  lessonId?: string;
}

export interface TokenUsage {
  input: number;
  output: number;
}

export type AiOutcome<T> =
  | { kind: 'ok'; value: T; modelRef: string; cached: boolean; usage: TokenUsage | null }
  /** DEMO_MODE and nothing cached. UI copy: "Not available offline". */
  | { kind: 'offline'; message: string }
  /** Primary and fallback both returned 429. The explainer offers own key / Use with my AI; a Workflow step throws to retry. */
  | { kind: 'rate-limited'; step: ModelStep }
  /** Output failed the schema after all repairs. */
  | { kind: 'invalid'; issues: readonly string[]; modelRef: string };

export interface AiClient {
  run<T>(req: AiRequest<T>): Promise<AiOutcome<T>>;
}

interface Message {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

/** Adapters translate messages and a JSON Schema to a provider wire body and back. Private to this file. */
interface Adapter {
  body(route: ResolvedRoute, messages: readonly Message[], jsonSchema: unknown): unknown;
  parse(res: unknown): { text: string; usage: TokenUsage | null };
}

const CompatResponse = z.object({
  choices: z.array(z.object({ message: z.object({ content: z.string() }) })).min(1),
  usage: z.object({ prompt_tokens: z.number(), completion_tokens: z.number() }).optional(),
});

const ADAPTERS: Record<ResolvedRoute['adapter'], Adapter> = {
  // AI Gateway's OpenAI-compatible endpoint. The provider is named in the model string.
  compat: {
    body: (route, messages, jsonSchema) => ({
      model: route.modelRef,
      temperature: route.temperature,
      messages,
      response_format: { type: 'json_schema', json_schema: { name: 'output', strict: true, schema: jsonSchema } },
    }),
    parse(res) {
      const parsed = CompatResponse.parse(res);
      return {
        text: parsed.choices[0]!.message.content,
        usage: parsed.usage ? { input: parsed.usage.prompt_tokens, output: parsed.usage.completion_tokens } : null,
      };
    },
  },
  'gemini-native': {
    body: () => {
      throw new Error('the gemini-native adapter is built in ticket #5 (PDF input)');
    },
    parse: () => {
      throw new Error('the gemini-native adapter is built in ticket #5 (PDF input)');
    },
  },
};

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

type Attempt = { kind: 'ok'; text: string; usage: TokenUsage | null } | { kind: 'rate-limited' };

export function createAiClient(env: AppEnv, fetchFn: typeof fetch = (...args) => fetch(...args)): AiClient {
  async function attempt(route: ResolvedRoute, messages: readonly Message[], jsonSchema: unknown, cacheKey: string): Promise<Attempt> {
    const res = await fetchFn(route.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${env.secret(route.keySecret)}`,
        'cf-aig-cache-key': cacheKey,
      },
      body: JSON.stringify(ADAPTERS[route.adapter].body(route, messages, jsonSchema)),
    });
    if (res.status === 429) return { kind: 'rate-limited' };
    if (!res.ok) throw new Error(`${route.modelRef} returned HTTP ${res.status}`);
    return { kind: 'ok', ...ADAPTERS[route.adapter].parse(await res.json()) };
  }

  return {
    async run<T>(req: AiRequest<T>): Promise<AiOutcome<T>> {
      const key = await sha256Hex(JSON.stringify([req.step, req.promptVersion, ...req.key]));

      const hit = await cacheGet(env.db, key);
      if (hit) {
        const cached = req.output.safeParse(JSON.parse(hit.responseJson));
        // An entry that no longer fits the schema is a miss, not an error: the prompt moved on.
        if (cached.success) return { kind: 'ok', value: cached.data, modelRef: hit.model, cached: true, usage: null };
      }
      if (env.demoMode) return { kind: 'offline', message: OFFLINE_MESSAGE };

      let route = resolveRoute(env.registry, req.step);
      const jsonSchema = z.toJSONSchema(req.output);
      const messages: Message[] = [
        { role: 'system', content: req.prompt.system },
        { role: 'user', content: req.prompt.user.map((p) => p.text).join('\n\n') },
      ];
      let usage = null as TokenUsage | null;
      let issues: string[] = [];

      for (let repairs = 0; repairs <= env.registry.limits.repairAttempts; repairs++) {
        const attemptKey = repairs === 0 ? key : `${key}:repair-${repairs}`;
        let result = await attempt(route, messages, jsonSchema, attemptKey);
        if (result.kind === 'rate-limited' && route.fallback) {
          route = route.fallback;
          result = await attempt(route, messages, jsonSchema, attemptKey);
        }
        if (result.kind === 'rate-limited') return { kind: 'rate-limited', step: req.step };
        if (result.usage) usage = { input: (usage?.input ?? 0) + result.usage.input, output: (usage?.output ?? 0) + result.usage.output };

        const parsed = parseOutput(result.text, req.output);
        if (parsed.ok) {
          await cachePut(env.db, {
            key,
            kind: req.step,
            lessonId: req.lessonId ?? null,
            responseJson: JSON.stringify(parsed.value),
            model: route.modelRef,
          });
          return { kind: 'ok', value: parsed.value, modelRef: route.modelRef, cached: false, usage };
        }
        issues = parsed.issues;
        messages.push(
          { role: 'assistant', content: result.text },
          { role: 'user', content: `Your previous answer was invalid:\n${issues.join('\n')}\nReturn corrected JSON only.` },
        );
      }
      return { kind: 'invalid', issues, modelRef: route.modelRef };
    },
  };
}

function parseOutput<T>(text: string, schema: z.ZodType<T>): { ok: true; value: T } | { ok: false; issues: string[] } {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, issues: ['The answer is not valid JSON.'] };
  }
  const parsed = schema.safeParse(json);
  return parsed.success
    ? { ok: true, value: parsed.data }
    : { ok: false, issues: parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`) };
}
