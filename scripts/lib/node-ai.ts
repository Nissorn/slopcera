import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import models from '../../config/models.json';
import { type AiClient, createAiClient } from '../../src/ai';
import { type AppEnv, appEnv } from '../../src/env';
import type { ModelStep } from '../../src/domain';

/** One `ai_cache` row. The file of them is the offline scripts' resume cache and the demo's stored model output. */
export interface Recorded {
  key: string;
  kind: ModelStep;
  lessonId: string | null;
  responseJson: string;
  model: string;
}

/** Answers the two statements `src/store/ai-cache.ts` issues from a JSON file instead of D1. */
function recordedDb(file: string, touched: Set<string>): D1Database {
  const rows = new Map<string, Recorded>(
    existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Recorded[]).map((r) => [r.key, r]) : [],
  );
  const save = () => {
    mkdirSync(dirname(file), { recursive: true });
    const sorted = [...rows.values()].sort((a, b) => a.key.localeCompare(b.key));
    writeFileSync(`${file}.tmp`, `${JSON.stringify(sorted, null, 2)}\n`);
    renameSync(`${file}.tmp`, file);
  };
  const prepare = () => ({
    bind: (key: string, kind: ModelStep, lessonId: string | null, responseJson: string, model: string) => ({
      async first() {
        touched.add(key);
        const row = rows.get(key);
        return row ? { response_json: row.responseJson, model: row.model } : null;
      },
      async run() {
        touched.add(key);
        if (!rows.has(key)) {
          rows.set(key, { key, kind, lessonId, responseJson, model });
          save();
        }
        return {};
      },
    }),
  });
  return { prepare } as unknown as D1Database;
}

function envFile(path: string): Record<string, string> {
  if (!existsSync(path)) return {};
  const vars: Record<string, string> = {};
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const m = line.match(/^([A-Z][A-Z0-9_]*)=(.*)$/);
    if (m) vars[m[1]!] = m[2]!.trim().replace(/^(["'])(.*)\1$/, '$2');
  }
  return vars;
}

const GATEWAY = 'https://gateway.invalid';
const GEMINI = 'https://generativelanguage.googleapis.com';
const OPENROUTER = 'https://openrouter.ai/api/v1/chat/completions';

/** The account has no AI Gateway, so offline scripts send each gateway URL to its provider. */
function direct(url: string, init: RequestInit): [string, RequestInit] {
  if (!url.startsWith(`${GATEWAY}/`)) return [url, init];
  const path = url.slice(GATEWAY.length).split('/').slice(3).join('/');
  if (path !== 'compat/chat/completions') return [`${GEMINI}/${path.replace(/^google-ai-studio\//, '')}`, init];
  const body = JSON.parse(init.body as string) as { model: string };
  const [provider, ...model] = body.model.split('/');
  const target = provider === 'openrouter' ? OPENROUTER : `${GEMINI}/v1beta/openai/chat/completions`;
  return [target, { ...init, body: JSON.stringify({ ...body, model: model.join('/') }) }];
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const REQUEST_TIMEOUT_MS = 240_000;
const BACKOFF_MS = [5_000, 15_000, 30_000, 60_000];

const directFetch: typeof fetch = async (input, init = {}) => {
  const [url, request] = direct(String(input), init);
  const stream = request.body instanceof ReadableStream;
  for (let attempt = 0; ; attempt++) {
    // A hung model call would otherwise wait for undici's 5 minute headers timeout, then crash the script.
    const res = await fetch(url, stream ? ({ ...request, duplex: 'half' } as RequestInit) : { ...request, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) }).catch((e: unknown) => {
      if (stream || !(e instanceof Error) || e.name !== 'TimeoutError') throw e;
      console.warn(`${new URL(url).host} gave no answer in ${REQUEST_TIMEOUT_MS / 1000}s`);
      return new Response(null, { status: 503 });
    });
    // A chat 429 is left to the client, which moves to the fallback model. A stream body cannot be resent.
    const busy = res.status === 503 || (res.status === 429 && url.endsWith('/decisions'));
    if (!res.ok) console.warn(`${new URL(url).host} HTTP ${res.status}`);
    if (!busy || stream || attempt >= BACKOFF_MS.length) return res;
    await wait(BACKOFF_MS[attempt]!);
  }
};

export interface NodeAi {
  ai: AiClient;
  app: AppEnv;
  /** Keys this process read or wrote, so a finished script can drop recorded rows nothing asks for any more. */
  touched: ReadonlySet<string>;
}

/** Models to use instead of the ones in `config/models.json`, for a free-tier model that is overloaded or hangs. */
export type ModelOverrides = Partial<Record<ModelStep, string>>;

export function nodeAi(recordFile: string, bucket: Pick<R2Bucket, 'get'> = { get: async () => null }, overrides: ModelOverrides = {}): NodeAi {
  const steps = Object.fromEntries(
    Object.entries(models.steps).map(([step, route]) => [step, { ...route, model: overrides[step as ModelStep] ?? route.model }]),
  );
  (globalThis as Record<string, unknown>).FixedLengthStream ??= class extends TransformStream {
    // The Workers class takes the byte length. A Node TransformStream would read it as the transformer.
    constructor(_size: number) {
      super();
    }
  };
  const touched = new Set<string>();
  const app = appEnv({
    ...envFile('.env'),
    ...envFile('.dev.vars'),
    ...process.env,
    DB: recordedDb(recordFile, touched),
    BUCKET: bucket,
    DEMO_MODE: 'false',
    // These scripts call the providers directly, which must not receive the gateway token.
    AI_GATEWAY_TOKEN: '',
    MODEL_REGISTRY: { ...models, steps, gateway: { baseUrl: GATEWAY, accountId: 'direct', gatewayId: 'direct' } },
  });
  return { ai: createAiClient(app, directFetch), app, touched };
}

/** Rewrites the record file with only the rows in `keep`. Call it after a run that completed. */
export function pruneRecorded(file: string, keep: ReadonlySet<string>): number {
  const rows = JSON.parse(readFileSync(file, 'utf8')) as Recorded[];
  const kept = rows.filter((r) => keep.has(r.key));
  writeFileSync(file, `${JSON.stringify(kept, null, 2)}\n`);
  return rows.length - kept.length;
}
