import { z } from 'zod';
import type { ModelStep, TokenUsage } from '~/domain';
import type { AppEnv } from '~/env';
import { cacheGet, cachePut } from '~/store';
import { type ResolvedRoute, resolveRoute } from './registry';

export const OFFLINE_MESSAGE = 'This answer is not available offline. The demo serves saved answers only.';
export const COMPILE_OFFLINE_MESSAGE = 'Compiling needs a live model, so it is off in demo mode.';

/** A `file` part is a Files API upload. Only the `gemini-native` adapter can send one. */
export type PromptPart = { kind: 'text'; text: string } | { kind: 'file'; uri: string; mimeType: string };

export interface Prompt {
  system: string;
  user: readonly PromptPart[];
}

export interface UploadRequest {
  body: ReadableStream;
  /** Bytes in `body`. The upload declares it up front, so it must be exact. */
  size: number;
  mimeType: string;
  displayName: string;
}

export interface UploadedFile {
  uri: string;
  mimeType: string;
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
  /** The API sorts the keys alphabetically. */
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

export type AiOutcome<T> =
  | { kind: 'ok'; value: T; modelRef: string; cached: boolean; usage: TokenUsage | null }
  | { kind: 'offline'; message: string }
  | { kind: 'rate-limited'; step: ModelStep }
  | { kind: 'invalid'; issues: readonly string[]; modelRef: string };

export interface AiClient {
  run<T>(req: AiRequest<T>): Promise<AiOutcome<T>>;
  /** No repair loop: the API answers from the options given. A bad response is `invalid`. */
  decide(req: DecisionRequest): Promise<AiOutcome<DecisionAnswers>>;
  /**
   * Gemini Files API resumable upload through AI Gateway. Throws on a failed request and on a file that
   * is not ACTIVE, so a Workflow step retries it. Never runs in demo mode.
   */
  upload(step: Exclude<ModelStep, 'fallback'>, file: UploadRequest): Promise<UploadedFile>;
}

interface Message {
  role: 'system' | 'user' | 'assistant';
  parts: readonly PromptPart[];
}

function textOf(m: Message): string {
  return m.parts
    .map((p) => {
      if (p.kind === 'file') throw new Error('this route cannot take a file: only the gemini-native adapter can');
      return p.text;
    })
    .join('\n\n');
}

type ChatAdapterName = Exclude<ResolvedRoute['adapter'], 'decisions'>;

interface Adapter {
  authHeaders(apiKey: string): Record<string, string>;
  body(route: ResolvedRoute, messages: readonly Message[], jsonSchema: unknown): unknown;
  parse(res: unknown): { text: string; usage: TokenUsage | null };
}

const CompatResponse = z.object({
  choices: z.array(z.object({ message: z.object({ content: z.string() }) })).min(1),
  usage: z.object({ prompt_tokens: z.number(), completion_tokens: z.number() }).optional(),
});

const NativeResponse = z.object({
  candidates: z
    .array(z.object({ content: z.object({ parts: z.array(z.object({ text: z.string().optional() })).default([]) }).optional() }))
    .default([]),
  usageMetadata: z.object({ promptTokenCount: z.number(), candidatesTokenCount: z.number().default(0) }).optional(),
});

const ADAPTERS: Record<ChatAdapterName, Adapter> = {
  // AI Gateway's OpenAI-compatible endpoint. The provider is named in the model string.
  compat: {
    authHeaders: (apiKey) => ({ authorization: `Bearer ${apiKey}` }),
    body: (route, messages, jsonSchema) => ({
      model: route.modelRef,
      temperature: route.temperature,
      messages: messages.map((m) => ({ role: m.role, content: textOf(m) })),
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
    authHeaders: (apiKey) => ({ 'x-goog-api-key': apiKey }),
    body: (route, messages, jsonSchema) => ({
      systemInstruction: { parts: messages.filter((m) => m.role === 'system').flatMap((m) => m.parts.map((p) => nativePart(p))) },
      contents: messages
        .filter((m) => m.role !== 'system')
        .map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: m.parts.map((p) => nativePart(p)) })),
      generationConfig: {
        temperature: route.temperature,
        responseMimeType: 'application/json',
        responseJsonSchema: withoutDialect(jsonSchema),
      },
    }),
    parse(res) {
      const parsed = NativeResponse.parse(res);
      const text = (parsed.candidates[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('');
      const u = parsed.usageMetadata;
      return { text, usage: u ? { input: u.promptTokenCount, output: u.candidatesTokenCount } : null };
    },
  },
};

function withoutDialect(jsonSchema: unknown) {
  const { $schema: _dialect, ...rest } = jsonSchema as Record<string, unknown>;
  return rest;
}

function nativePart(p: PromptPart) {
  return p.kind === 'text' ? { text: p.text } : { fileData: { mimeType: p.mimeType, fileUri: p.uri } };
}

const UploadResponse = z.object({ file: z.object({ uri: z.string().min(1), mimeType: z.string().min(1), state: z.string() }) });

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

/** Adds the gateway token to gateway requests. An upload continues on a provider URL, which must not see it. */
function withGatewayToken(env: AppEnv, send: typeof fetch): typeof fetch {
  const token = env.gatewayToken;
  if (!token) return send;
  const gateway = `${env.registry.gateway.baseUrl}/`;
  return (input, init) => {
    if (!String(input).startsWith(gateway)) return send(input, init);
    const headers = new Headers(init?.headers);
    headers.set('cf-aig-authorization', `Bearer ${token}`);
    return send(input, { ...init, headers });
  };
}

export function createAiClient(env: AppEnv, transport: typeof fetch = (...args) => fetch(...args)): AiClient {
  const fetchFn = withGatewayToken(env, transport);
  async function attempt(route: ResolvedRoute, messages: readonly Message[], jsonSchema: unknown, cacheKey: string): Promise<Attempt> {
    const adapter = chatAdapter(route);
    const res = await fetchFn(route.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...adapter.authHeaders(env.secret(route.keySecret)),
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
      const first = resolveRoute(env.registry, req.step);
      if (first.adapter !== 'decisions') throw new Error(`step ${req.step} is not a Decisions step: call run(), not decide()`);
      const key = await sha256Hex(JSON.stringify([req.step, req.promptVersion, ...req.key]));

      const hit = await cacheGet(env.db, key);
      if (hit) {
        const cached = DecisionAnswers.safeParse(JSON.parse(hit.responseJson));
        if (cached.success) return { kind: 'ok', value: cached.data, modelRef: hit.model, cached: true, usage: null };
      }
      if (env.demoMode) return { kind: 'offline', message: OFFLINE_MESSAGE };

      const questions = Object.fromEntries(Object.entries(req.questions).map(([id, q]) => [id, { type: 'choice', ...q }]));
      const ask = (to: ResolvedRoute) =>
        fetchFn(to.url, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-goog-api-key': env.secret(to.keySecret), 'cf-aig-cache-key': key },
          body: JSON.stringify({ model: to.model, input: req.input, questions }),
        });
      let route = first;
      let res = await ask(route);
      if (res.status === 429 && route.fallback) {
        route = route.fallback;
        res = await ask(route);
      }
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

    async upload(step, file) {
      if (env.demoMode) throw new Error(OFFLINE_MESSAGE);
      const route = resolveRoute(env.registry, step);
      if (!route.uploadUrl) throw new Error(`step ${step} has no file upload: only the gemini-native adapter has one`);
      const apiKey = env.secret(route.keySecret);

      const start = await fetchFn(route.uploadUrl, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-goog-api-key': apiKey,
          'x-goog-upload-protocol': 'resumable',
          'x-goog-upload-command': 'start',
          'x-goog-upload-header-content-length': String(file.size),
          'x-goog-upload-header-content-type': file.mimeType,
        },
        body: JSON.stringify({ file: { display_name: file.displayName } }),
      });
      if (!start.ok) throw new Error(`file upload start returned HTTP ${start.status}`);
      const target = start.headers.get('x-goog-upload-url');
      if (!target?.startsWith('https://')) throw new Error('file upload start returned no https x-goog-upload-url');

      // The key is not sent to the returned URL: it carries its own upload id.
      const fixed = new FixedLengthStream(file.size);
      file.body.pipeTo(fixed.writable).catch(() => {});
      const done = await fetchFn(target, {
        method: 'POST',
        headers: {
          'content-length': String(file.size),
          'x-goog-upload-offset': '0',
          'x-goog-upload-command': 'upload, finalize',
        },
        body: fixed.readable,
      });
      if (!done.ok) throw new Error(`file upload returned HTTP ${done.status}`);
      const parsed = UploadResponse.safeParse(await done.json());
      if (!parsed.success) throw new Error('file upload returned an unreadable response');
      const { uri, mimeType, state } = parsed.data.file;
      if (state !== 'ACTIVE') throw new Error(`uploaded file is ${state}, not ACTIVE yet`);
      return { uri, mimeType };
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
        { role: 'system', parts: [{ kind: 'text', text: req.prompt.system }] },
        { role: 'user', parts: req.prompt.user },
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
          { role: 'assistant', parts: [{ kind: 'text', text: result.text }] },
          { role: 'user', parts: [{ kind: 'text', text: `Your previous answer was invalid:\n${issues.join('\n')}\nReturn corrected JSON only.` }] },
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
