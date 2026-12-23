import { z } from 'zod';
import type { ModelStep } from '~/domain';
import type { AppEnv } from '~/env';
import { cacheGet, cachePut } from '~/store';
import { type ResolvedRoute, resolveRoute } from './registry';

export const OFFLINE_MESSAGE = 'This answer is not available offline. The demo serves saved answers only.';

export interface Prompt {
  system: string;
  user: readonly { kind: 'text'; text: string }[];
}

export interface AiRequest<T> {
  step: Exclude<ModelStep, 'fallback'>;
  key: readonly string[];
  promptVersion: string;
  prompt: Prompt;
  output: z.ZodType<T>;
  lessonId?: string;
}

export interface DecisionQuestion {
  instructions: string;
  /** Option key to what that option means. The API sorts the keys alphabetically. */
  criteria: Readonly<Record<string, string>>;
}

/** One request, many isolated multiple-choice questions over a shared `input`. */
export interface DecisionRequest {
  step: Exclude<ModelStep, 'fallback'>;
  key: readonly string[];
  promptVersion: string;
  input: string;
  questions: Readonly<Record<string, DecisionQuestion>>;
  lessonId?: string;
}

export const DecisionAnswers = z.record(z.string(), z.object({ choice: z.string(), probabilities: z.record(z.string(), z.number()) }));
export type DecisionAnswers = z.infer<typeof DecisionAnswers>;

export interface TokenUsage {
  input: number;
  output: number;
}

export type AiOutcome<T> =
  | { kind: 'ok'; value: T; modelRef: string; cached: boolean; usage: TokenUsage | null }
  | { kind: 'offline'; message: string }
  | { kind: 'rate-limited'; step: ModelStep }
  | { kind: 'invalid'; issues: readonly string[]; modelRef: string };

export interface AiClient {
  run<T>(req: AiRequest<T>): Promise<AiOutcome<T>>;
  /** No repair loop: the API answers from the options given. A bad response is `invalid`. */
  decide(req: DecisionRequest): Promise<AiOutcome<DecisionAnswers>>;
}

interface Message {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

type ChatAdapterName = Exclude<ResolvedRoute['adapter'], 'decisions'>;

interface Adapter {
  body(route: ResolvedRoute, messages: readonly Message[], jsonSchema: unknown): unknown;
  parse(res: unknown): { text: string; usage: TokenUsage | null };
}

const CompatResponse = z.object({
  choices: z.array(z.object({ message: z.object({ content: z.string() }) })).min(1),
  usage: z.object({ prompt_tokens: z.number(), completion_tokens: z.number() }).optional(),
});

const ADAPTERS: Record<ChatAdapterName, Adapter> = {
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

const DecisionsResponse = z.object({
  answers: DecisionAnswers,
  usage: z.object({ total_input_tokens: z.number(), total_output_tokens: z.number() }).optional(),
});

function chatAdapter(route: ResolvedRoute): Adapter {
  if (route.adapter === 'decisions') throw new Error(`step ${route.step} is a Decisions step: call decide(), not run()`);
  return ADAPTERS[route.adapter];
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

type Attempt = { kind: 'ok'; text: string; usage: TokenUsage | null } | { kind: 'rate-limited' };

export function createAiClient(env: AppEnv, fetchFn: typeof fetch = (...args) => fetch(...args)): AiClient {
  async function attempt(route: ResolvedRoute, messages: readonly Message[], jsonSchema: unknown, cacheKey: string): Promise<Attempt> {
    const adapter = chatAdapter(route);
    const res = await fetchFn(route.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${env.secret(route.keySecret)}`,
        'cf-aig-cache-key': cacheKey,
      },
      body: JSON.stringify(adapter.body(route, messages, jsonSchema)),
    });
    if (res.status === 429) return { kind: 'rate-limited' };
    if (!res.ok) throw new Error(`${route.modelRef} returned HTTP ${res.status}`);
    return { kind: 'ok', ...adapter.parse(await res.json()) };
  }

  return {
    async decide(req) {
      const route = resolveRoute(env.registry, req.step);
      if (route.adapter !== 'decisions') throw new Error(`step ${req.step} is not a Decisions step: call run(), not decide()`);
      const key = await sha256Hex(JSON.stringify([req.step, req.promptVersion, ...req.key]));

      const hit = await cacheGet(env.db, key);
      if (hit) {
        const cached = DecisionAnswers.safeParse(JSON.parse(hit.responseJson));
        if (cached.success) return { kind: 'ok', value: cached.data, modelRef: hit.model, cached: true, usage: null };
      }
      if (env.demoMode) return { kind: 'offline', message: OFFLINE_MESSAGE };

      const res = await fetchFn(route.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': env.secret(route.keySecret), 'cf-aig-cache-key': key },
        body: JSON.stringify({
          model: route.model,
          input: req.input,
          questions: Object.fromEntries(Object.entries(req.questions).map(([id, q]) => [id, { type: 'choice', ...q }])),
        }),
      });
      if (res.status === 429) return { kind: 'rate-limited', step: req.step };
      if (!res.ok) throw new Error(`${route.modelRef} returned HTTP ${res.status}`);

      const parsed = DecisionsResponse.safeParse(await res.json());
      if (!parsed.success) {
        return { kind: 'invalid', issues: parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`), modelRef: route.modelRef };
      }
      await cachePut(env.db, {
        key,
        kind: req.step,
        lessonId: req.lessonId ?? null,
        responseJson: JSON.stringify(parsed.data.answers),
        model: route.modelRef,
      });
      const { usage } = parsed.data;
      return {
        kind: 'ok',
        value: parsed.data.answers,
        modelRef: route.modelRef,
        cached: false,
        usage: usage ? { input: usage.total_input_tokens, output: usage.total_output_tokens } : null,
      };
    },

    async run<T>(req: AiRequest<T>): Promise<AiOutcome<T>> {
      let route = resolveRoute(env.registry, req.step);
      chatAdapter(route);
      const key = await sha256Hex(JSON.stringify([req.step, req.promptVersion, ...req.key]));

      const hit = await cacheGet(env.db, key);
      if (hit) {
        const cached = req.output.safeParse(JSON.parse(hit.responseJson));
        if (cached.success) return { kind: 'ok', value: cached.data, modelRef: hit.model, cached: true, usage: null };
      }
      if (env.demoMode) return { kind: 'offline', message: OFFLINE_MESSAGE };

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
